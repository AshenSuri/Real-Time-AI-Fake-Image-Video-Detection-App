/**
 * Fact checks: images + videos (SQLite + local files under `fact_checks/` / `videos/`).
 *
 * Fast video path (≤30s budget): ≤5 strategic timestamps, 224² frames, early stop, majority vote,
 * confidence = mean of winning-label frames only; persists one `fact_checks` row (no per-frame DB).
 *
 * STRICT OFFLINE NOTE: `classifyImage` may still use cloud from your pipeline — swap in TFLite-only
 * for strictly local behavior.
 */

import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { getDatabase, ensureDatabaseReady, sanitizeSqlBindings, runSerializedDb } from '../database/db';
import { generateUniqueMediaFilename } from '../utils/generateUniqueMediaFilename';
import { resizeFrameForDetection } from '../utils/resizeFrameForDetection';
import { extractFramesFromVideo } from './extractFramesFromVideo';
import { extractLimitedFrames } from './extractLimitedFrames';
import {
  processVideoFast,
  combineFastFrameResults,
  VIDEO_FAST_MAX_FRAMES,
} from './videoFactCheckFast';
import { logVideoFactCheck } from '../utils/videoFactCheckDebugLog';
import { normalizePickedVideo, fallbackNormalizedVideo } from '../utils/normalizePickedVideo';
import { validateLocalVideo } from '../utils/validateLocalVideo';
import {
  importVideoToLocalStorage,
  ensureLocalVideoFile,
  formatVideoImportPipelineError,
} from './videoImportService';
import { buildInsightsFromClassification, serializeFactCheckInsights } from '../utils/factCheckInsights';

export { normalizePickedVideo, fallbackNormalizedVideo } from '../utils/normalizePickedVideo';
export { validateLocalVideo } from '../utils/validateLocalVideo';

export { initializeDatabase, ensureDatabaseReady, runSerializedDb } from '../database/db';
export { extractFramesFromVideo } from './extractFramesFromVideo';
export {
  getOptimizedFrameTimestamps,
  combineFastFrameResults,
  processVideoFast,
  VIDEO_FAST_MAX_FRAMES,
  VIDEO_FAST_TIMEOUT_MS,
  VIDEO_FAST_HIGH_CONF_THRESHOLD,
} from './videoFactCheckFast';
export { extractLimitedFrames } from './extractLimitedFrames';
export { resizeFrameForModel } from '../utils/resizeFrameForModel';
export { withTimeout } from '../utils/withTimeout';

/** @type {string | null} */
let cachedFactDir = null;

async function getFactChecksDirectoryUri() {
  if (cachedFactDir) return cachedFactDir;
  const base = FileSystem.documentDirectory;
  if (!base) {
    throw new Error('[factCheck] documentDirectory is not available');
  }
  const dir = `${base}fact_checks/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  cachedFactDir = dir;
  return dir;
}

/**
 * On web, `expo-image-picker` often yields `blob:` URLs that are revoked as soon as the pick
 * promise resolves — any later `fetch`/`<video>`/copy then sees an empty revoked URL. Clone to a
 * fresh Object URL (and revoke it after the pipeline completes).
 *
 * @param {string} uri
 * @returns {Promise<{ workUri: string; revokeStabilized: () => void }>}
 */
async function stabilizePickerVideoUriForPipeline(uri) {
  if (
    Platform.OS !== 'web' ||
    typeof fetch === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    !uri ||
    typeof uri !== 'string'
  ) {
    return { workUri: uri, revokeStabilized: () => {} };
  }
  /** Remote / data URIs stay as-is */
  if (!/^blob:/i.test(uri)) {
    return { workUri: uri, revokeStabilized: () => {} };
  }
  try {
    const resp = await fetch(uri);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    const stable = URL.createObjectURL(blob);
    return {
      workUri: stable,
      revokeStabilized: () => {
        try {
          URL.revokeObjectURL(stable);
        } catch {
          // ignore
        }
      },
    };
  } catch (e) {
    console.warn('[factCheck] Web video blob stabilization failed (using original URI):', e);
    return { workUri: uri, revokeStabilized: () => {} };
  }
}

/** @param {string | null | undefined} uri */
async function deleteTempFrameThumbnail(uri) {
  if (!uri || typeof uri !== 'string') return;
  if (uri.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(uri);
    } catch {
      // ignore
    }
    return;
  }
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // ignore
  }
}

/** @param {(string | null | undefined)[]} xs */
function uniqueOrderedCandidateUris(xs) {
  const seen = new Set();
  const out = [];
  for (const u of xs) {
    if (typeof u !== 'string' || !u) continue;
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

/**
 * Ensures at least one timestamp-0 thumbnail can be produced before the full multi-frame pipeline.
 *
 * @param {(string | null | undefined)[]} candidateUris
 * @returns {Promise<boolean>}
 */
/**
 * @param {(string | null | undefined)[]} candidateUris
 * @returns {Promise<boolean>}
 */
async function runThumbPreflight(candidateUris) {
  const uris = uniqueOrderedCandidateUris(candidateUris);
  for (const u of uris) {
    try {
      const batch = await extractLimitedFrames(u, [0]);
      const u0 = batch[0]?.uri;
      if (u0 && typeof u0 === 'string') {
        await deleteTempFrameThumbnail(u0);
        logVideoFactCheck('preflight.ok', { candidatePrefix: u.slice(0, 96) });
        return true;
      }
    } catch (e) {
      logVideoFactCheck('preflight.err', {
        candidatePrefix: typeof u === 'string' ? u.slice(0, 96) : '',
        err: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return false;
}

export function inferMediaTypeFromAsset(asset) {
  if (!asset) return 'image';
  if (asset.type === 'video') return 'video';
  if (asset.type === 'image') return 'image';
  if (typeof asset.duration === 'number' && asset.duration > 0) return 'video';
  const u = (asset.uri || '').toLowerCase();
  if (/\.(mp4|mov|m4v|webm)(\?|$)/.test(u)) return 'video';
  return 'image';
}

/**
 * Image-only library picker.
 * @returns {Promise<{ canceled: true } | { canceled: false; asset: import('expo-image-picker').ImagePickerAsset; mediaType: 'image' }>}
 */
export async function pickMedia() {
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (status !== 'granted') {
    const err = new Error('Photo library permission was denied');
    err.code = 'PERMISSION_DENIED';
    throw err;
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 1,
  });

  if (result.canceled || !result.assets?.[0]) {
    return { canceled: true };
  }

  const asset = result.assets[0];
  return { canceled: false, asset, mediaType: 'image' };
}

/**
 * Video-only library picker.
 * @returns {Promise<{ canceled: true } | { canceled: false; asset: import('expo-image-picker').ImagePickerAsset }>}
 */
export async function pickVideo() {
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (status !== 'granted') {
    const err = new Error('Photo library permission was denied');
    err.code = 'PERMISSION_DENIED';
    throw err;
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsEditing: false,
    quality: 1,
    ...(Platform.OS === 'ios'
      ? {
          preferredAssetRepresentationMode:
            ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
        }
      : {}),
  });

  if (result.canceled || !result.assets?.[0]) {
    return { canceled: true };
  }

  return { canceled: false, asset: result.assets[0] };
}

/**
 * Record a short video with the device camera.
 * @returns {Promise<{ canceled: true } | { canceled: false; asset: import('expo-image-picker').ImagePickerAsset }>}
 */
export async function recordVideo() {
  const { status } = await ImagePicker.requestCameraPermissionsAsync();
  if (status !== 'granted') {
    const err = new Error('Camera permission was denied');
    err.code = 'PERMISSION_DENIED';
    throw err;
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['videos'],
    allowsEditing: false,
    quality: 1,
  });

  if (result.canceled || !result.assets?.[0]) {
    return { canceled: true };
  }

  return { canceled: false, asset: result.assets[0] };
}

/**
 * @param {string} sourceUri
 * @param {'image' | 'video'} mediaType
 */
export async function saveMediaLocally(sourceUri, mediaType) {
  if (!sourceUri || typeof sourceUri !== 'string') {
    throw new Error('[factCheck] saveMediaLocally: invalid sourceUri');
  }

  if (!FileSystem.documentDirectory) {
    let size = 0;
    try {
      const info = await FileSystem.getInfoAsync(sourceUri);
      if (info.exists && typeof info.size === 'number') size = info.size;
    } catch {
      // ignore
    }
    const filename = generateUniqueMediaFilename(sourceUri, mediaType);
    return { localUri: sourceUri, filename, size };
  }

  const dir = await getFactChecksDirectoryUri();
  const filename = generateUniqueMediaFilename(sourceUri, mediaType);
  const destUri = `${dir}${filename}`;

  await FileSystem.copyAsync({ from: sourceUri, to: destUri });

  const info = await FileSystem.getInfoAsync(destUri);
  const size = info.exists && typeof info.size === 'number' ? info.size : 0;

  return { localUri: destUri, filename, size };
}

/** @param {string} sourceUri */
export async function saveVideoLocally(sourceUri) {
  return saveMediaLocally(sourceUri, 'video');
}

/**
 * @param {'authentic' | 'ai_generated' | 'uncertain'} result
 * @returns {'REAL' | 'FAKE' | 'UNCERTAIN'}
 */
export function detectionResultToPredictionLabel(result) {
  if (result === 'authentic') return 'REAL';
  if (result === 'ai_generated') return 'FAKE';
  return 'UNCERTAIN';
}

/**
 * Majority class vote + arithmetic mean confidence (all processed frames).
 * @param {Array<import('../detection').ImageClassificationResult>} classificationResults
 */
export function combineFrameResults(classificationResults) {
  if (!classificationResults.length) {
    throw new Error('[factCheck] combineFrameResults: no frame results');
  }

  const avgConfidence =
    classificationResults.reduce((s, r) => s + (typeof r.confidence === 'number' ? r.confidence : 0), 0) /
    classificationResults.length;

  /** @type {Record<'REAL' | 'FAKE' | 'UNCERTAIN', number>} */
  const tally = { REAL: 0, FAKE: 0, UNCERTAIN: 0 };
  for (const r of classificationResults) {
    const l = detectionResultToPredictionLabel(r.detectionResult);
    if (l === 'REAL') tally.REAL += 1;
    else if (l === 'FAKE') tally.FAKE += 1;
    else tally.UNCERTAIN += 1;
  }

  /** Prefer REAL vs FAKE by count; UNCERTAIN competes separately. Tie-break order: REAL, FAKE, UNCERTAIN. */
  /** @type {Array<'REAL' | 'FAKE' | 'UNCERTAIN'>} */
  const order = ['REAL', 'FAKE', 'UNCERTAIN'];
  let winner = 'UNCERTAIN';
  let bestCount = -1;
  for (const k of order) {
    if (tally[k] > bestCount) {
      bestCount = tally[k];
      winner = k;
    }
  }

  return {
    predictionLabel: winner,
    confidence: avgConfidence,
    frameCount: classificationResults.length,
    tally,
  };
}

/** @deprecated use combineFrameResults */
export const combineFramePredictions = combineFrameResults;

/**
 * Resize each sampled frame then run `classifyImage` sequentially (keeps RAM/CPU predictable).
 *
 * @param {Array<{ uri: string; timestampMs: number }>} frames
 * @param {(uri: string) => Promise<import('../detection').ImageClassificationResult>} classifyImage
 * @returns {Promise<Array<{ frameIndex: number; timestampMs: number; resizedUri: string; classification: import('../detection').ImageClassificationResult }>>}
 */
export async function processExtractedFrames(frames, classifyImage) {
  /** @type {Array<{ frameIndex: number; timestampMs: number; resizedUri: string; classification: import('../detection').ImageClassificationResult }>} */
  const out = [];

  for (let i = 0; i < frames.length; i++) {
    const { uri: srcUri, timestampMs } = frames[i];
    const resizedUri = await resizeFrameForDetection(srcUri);
    const classification = await classifyImage(resizedUri);
    out.push({
      frameIndex: i,
      timestampMs,
      resizedUri,
      classification,
    });
  }

  return out;
}

/**
 * Persist a completed fast video check (single `fact_checks` row, no per-frame rows).
 *
 * @param {{
 *   mediaUri: string;
 *   mediaName?: string | null;
 *   mediaSize: number;
 *   predictionLabel: string;
 *   confidence: number;
 *   frameCount: number;
 *   processingTimeSeconds: number;
 *   createdAt?: string;
 *   insightsJson?: string | null;
 * }} row
 */
export async function saveVideoFactCheckResult(row) {
  return insertFactCheck({
    mediaUri: row.mediaUri,
    mediaType: 'video',
    mediaName: row.mediaName ?? null,
    mediaSize: row.mediaSize,
    predictionLabel: row.predictionLabel,
    confidence: row.confidence,
    frameCount: row.frameCount,
    processingTime: row.processingTimeSeconds,
    createdAt: row.createdAt,
    insightsJson: row.insightsJson ?? null,
  });
}

/**
 * @param {{
 *   mediaUri: string;
 *   mediaName?: string | null;
 *   mediaSize: number;
 *   predictionLabel: string;
 *   confidence: number;
 *   frameCount: number;
 *   processingTime?: number | null;
 *   createdAt?: string;
 * }} row
 */
export async function insertVideoFactCheck(row) {
  return insertFactCheck({
    mediaUri: row.mediaUri,
    mediaType: 'video',
    mediaName: row.mediaName ?? null,
    mediaSize: row.mediaSize,
    predictionLabel: row.predictionLabel,
    confidence: row.confidence,
    frameCount: row.frameCount,
    processingTime: row.processingTime ?? null,
    createdAt: row.createdAt,
    insightsJson: null,
  });
}

/**
 * End-to-end fast video fact check (≤5 frames, 30s wall-clock budget, temp files deleted).
 *
 * @param {{
 *   sourceUri: string;
 *   durationMs: number;
 *   classifyImage: (localUri: string) => Promise<import('../detection').ImageClassificationResult>;
 *   classifyFrame?: (localUri: string) => Promise<import('../detection').ImageClassificationResult>;
 *   pickerAsset?: import('expo-image-picker').ImagePickerAsset | null;
 *   mediaNameOverride?: string | null;
 *   signal?: AbortSignal;
 *   onVideoProgress?: (ev: {
 *     stage: 'extract' | 'process' | 'finalize';
 *     current: number;
 *     total: number;
 *   }) => void;
 * }} input
 */
export async function runVideoFactCheckPipeline(input) {
  const {
    sourceUri,
    durationMs,
    classifyImage,
    classifyFrame,
    pickerAsset,
    mediaNameOverride,
    signal,
    onVideoProgress,
  } = input;

  /** Prefer `classifyFrame` when provided (bounded cloud attempts for sampled frames). */
  const classifyFn = classifyFrame ?? classifyImage;

  const pipelineStartedAtMs = Date.now();
  /** @type {{ workUri: string; revokeStabilized: () => void }} */
  let stable = { workUri: sourceUri, revokeStabilized: () => {} };

  try {
    logVideoFactCheck('pipeline.start', {
      uriPrefix: typeof sourceUri === 'string' ? sourceUri.slice(0, 120) : '',
      hasPickerMeta: !!pickerAsset,
    });

    if (pickerAsset) {
      logVideoFactCheck('picker.asset', {
        uriPrefix: typeof pickerAsset.uri === 'string' ? pickerAsset.uri.slice(0, 120) : '',
        type: pickerAsset.type ?? null,
        mimeType: pickerAsset.mimeType ?? null,
        fileName: pickerAsset.fileName ?? null,
        fileSize: pickerAsset.fileSize ?? null,
        duration: pickerAsset.duration ?? null,
        width: pickerAsset.width ?? null,
        height: pickerAsset.height ?? null,
      });
    }

    let normalized = pickerAsset ? normalizePickedVideo(pickerAsset) : null;
    if (!normalized) {
      normalized = fallbackNormalizedVideo(sourceUri, {
        name: mediaNameOverride ?? null,
        durationMs: typeof durationMs === 'number' ? durationMs : null,
      });
    }
    if (!normalized?.uri) {
      throw new Error('No video URI was returned from the picker.');
    }

    logVideoFactCheck('video.normalized', {
      uriPrefix: normalized.uri.slice(0, 120),
      name: normalized.name,
      mimeType: normalized.mimeType,
      pickerReportedSize: normalized.size,
      durationMs: normalized.duration,
      width: normalized.width,
      height: normalized.height,
    });

    stable = await stabilizePickerVideoUriForPipeline(normalized.uri);
    if (stable.workUri !== normalized.uri) {
      logVideoFactCheck('pipeline.blobStabilized', { uriPrefix: stable.workUri.slice(0, 120) });
    }

    const copyFromUri = stable.workUri;

    let staging;
    try {
      const assetForImport = pickerAsset ? { ...pickerAsset, uri: copyFromUri } : null;
      const imp = assetForImport
        ? await importVideoToLocalStorage(assetForImport)
        : await ensureLocalVideoFile(copyFromUri, mediaNameOverride ?? null);

      if (!imp.success) {
        logVideoFactCheck('video.import.failed', { reason: imp.reason, message: imp.message });
        throw new Error(formatVideoImportPipelineError(imp));
      }

      staging = {
        localUri: imp.localUri,
        filename: imp.filename,
        sizeAfterCopy: typeof imp.fileSize === 'number' ? imp.fileSize : 0,
      };

      logVideoFactCheck('video.import.ok', {
        destPrefix: staging.localUri.slice(0, 120),
        sizeAfterCopy: staging.sizeAfterCopy,
      });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.startsWith('VIDEO_IMPORT_FAILED|')) {
        throw e;
      }
      logVideoFactCheck('video.import.exception', { message: m });
      if (__DEV__) console.warn('[factCheck] video import failed', m);
      throw new Error(`VIDEO_IMPORT_FAILED|unknown|The app could not import this video. ${m}`);
    }

    const validated = await validateLocalVideo(staging.localUri);
    logVideoFactCheck('video.validate.result', {
      ok: validated.ok,
      size: validated.ok ? validated.size : null,
      reason: validated.ok ? null : validated.reason,
    });
    if (!validated.ok) {
      throw new Error(`VIDEO_VALIDATION_FAILED ${validated.reason}`);
    }

    const effectiveDurationMs =
      typeof normalized.duration === 'number' && normalized.duration > 250
        ? normalized.duration
        : typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
          ? durationMs
          : 30_000;

    const preflightCandidates = uniqueOrderedCandidateUris([staging.localUri, copyFromUri]);

    logVideoFactCheck('preflight.begin', {
      candidates: preflightCandidates.length,
      stagedUriPrefix: staging.localUri.slice(0, 96),
      elapsedMs: Date.now() - pipelineStartedAtMs,
    });

    const preflightOk = await runThumbPreflight(preflightCandidates);
    if (!preflightOk) {
      throw new Error(
        'VIDEO_PREFLIGHT_NO_THUMBNAIL Could not read the first frame of this video. Try a shorter MP4 (H.264).',
      );
    }

    logVideoFactCheck('pipeline.frameExtraction.start', {
      stagedUriPrefix: staging.localUri.slice(0, 96),
      maxFrames: VIDEO_FAST_MAX_FRAMES,
      mediaSize: validated.size,
    });

    const fast = await processVideoFast({
      videoUriCandidates: uniqueOrderedCandidateUris([staging.localUri, copyFromUri]),
      durationMs: effectiveDurationMs,
      fileSizeBytes: validated.size ?? null,
      classifyImage: classifyFn,
      signal,
      startedAtMs: pipelineStartedAtMs,
      onProgress: onVideoProgress,
    });

    if (!fast.framePredictions.length) {
      const d = /** @type {{ thumbOk?: number; classifyFail?: number; extractMiss?: number; resizeFail?: number }} */ (
        fast.debug ?? {}
      );

      logVideoFactCheck('pipeline.noPredictions', { debug: d, timedOut: fast.timedOut });

      if ((d.thumbOk ?? 0) === 0) {
        throw new Error('VIDEO_EXTRACT_EMPTY Unable to analyze this video. Try a shorter MP4/H264 video.');
      }
      if ((d.resizeFail ?? 0) > 0 && (d.thumbOk ?? 0) > 0 && (d.classifyFail ?? 0) === 0) {
        throw new Error('VIDEO_RESIZE_FAILED Unable to analyze this video. Try a shorter MP4/H264 video.');
      }
      if ((d.classifyFail ?? 0) > 0) {
        throw new Error('VIDEO_CLASSIFY_ALL_FAILED Unable to analyze this video. Try a shorter MP4/H264 video.');
      }

      throw new Error('VIDEO_EXTRACT_EMPTY Unable to analyze this video. Try a shorter MP4/H264 video.');
    }

    const combined = combineFastFrameResults(fast.framePredictions, {
      plannedFrames: fast.plannedFrames,
      timestampsMs: fast.timestampsMs ?? [],
      durationMs: fast.effectiveDurationMs ?? effectiveDurationMs,
      timedOut: fast.timedOut,
      cancelled: fast.cancelled,
      analysisDurationMs: fast.analysisDurationMs ?? Math.round(fast.processingTimeSec * 1000),
    });

    /** Back-compat `{ localUri, filename, size }` shape for callers inspecting the saved media path */
    const saved = {
      localUri: staging.localUri,
      filename: staging.filename,
      size: validated.size,
    };

    const factCheckId = await saveVideoFactCheckResult({
      mediaUri: staging.localUri,
      mediaName: mediaNameOverride ?? normalized.name ?? staging.filename,
      mediaSize: validated.size,
      predictionLabel: combined.predictionLabel,
      confidence: combined.confidence,
      frameCount: combined.frameCount,
      processingTimeSeconds: fast.processingTimeSec,
      insightsJson: serializeFactCheckInsights({
        summary: combined.aiSummary || '',
        reasoning: Array.isArray(combined.reasoning) ? combined.reasoning : [],
        detectedArtifacts: Array.isArray(combined.detectedArtifacts) ? combined.detectedArtifacts : [],
        ...(combined.recommendation ? { recommendation: combined.recommendation } : {}),
      }),
    });

    logVideoFactCheck('pipeline.success', {
      frames: combined.frameCount,
      label: combined.predictionLabel,
      durationMs: Date.now() - pipelineStartedAtMs,
    });

    return {
      insertId: factCheckId,
      factCheckId,
      combined,
      saved,
      fast,
    };
  } finally {
    logVideoFactCheck('pipeline.done', {
      durationMs: Date.now() - pipelineStartedAtMs,
    });
    stable.revokeStabilized();
  }
}

/** Back-compat wrapper. */
export async function processVideoFactCheck(input) {
  const {
    sourceUri,
    durationMs,
    classifyImage,
    classifyFrame,
    pickerAsset,
    mediaNameOverride,
    signal,
    onVideoProgress,
    intervalMs: _i,
    maxFrames: _m,
    sourceType: _s,
  } = input;
  return runVideoFactCheckPipeline({
    sourceUri,
    durationMs,
    classifyImage,
    classifyFrame,
    pickerAsset,
    mediaNameOverride,
    signal,
    onVideoProgress,
  });
}

export async function processImageFactCheck(input) {
  const { sourceUri, classifyImage, sourceType: _s, mediaNameOverride } = input;

  const saved = await saveMediaLocally(sourceUri, 'image');
  const classification = await classifyImage(saved.localUri);

  const insertId = await insertFactCheck({
    mediaUri: saved.localUri,
    mediaType: 'image',
    mediaName: mediaNameOverride ?? saved.filename,
    mediaSize: saved.size,
    predictionLabel: detectionResultToPredictionLabel(classification.detectionResult),
    confidence: classification.confidence,
    frameCount: 1,
    processingTime: null,
    createdAt: new Date().toISOString(),
    insightsJson: serializeFactCheckInsights(buildInsightsFromClassification(classification)),
  });

  return { insertId, classification, saved };
}

export async function insertFactCheck(row) {
  return runSerializedDb(async () => {
    await ensureDatabaseReady();
    const db = await getDatabase();
    const createdAt = row.createdAt ?? new Date().toISOString();
    const processingTime =
      row.processingTime === undefined || row.processingTime === null
        ? null
        : Number(row.processingTime);
    const insightsJson =
      typeof row.insightsJson === 'string' && row.insightsJson.trim() ? row.insightsJson.trim() : null;
    const res = await db.runAsync(
      `INSERT INTO fact_checks (
      media_uri, media_type, media_name, media_size, prediction_label, confidence, frame_count, processing_time, insights_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      sanitizeSqlBindings([
        row.mediaUri ?? '',
        row.mediaType ?? 'unknown',
        row.mediaName ?? null,
        row.mediaSize ?? null,
        row.predictionLabel ?? null,
        row.confidence ?? null,
        row.frameCount ?? null,
        Number.isFinite(processingTime) ? processingTime : null,
        insightsJson,
        createdAt,
      ]),
    );
    return Number(res.lastInsertRowId);
  });
}

/**
 * Persist one floating-overlay screen capture + API JSON into `fact_checks` (image + insights_json).
 * @param {{ rawJson: string; jpegBase64: string }} input
 * @returns {Promise<number>} inserted row id
 */
export async function persistFloatingOverlayFactCheck(input) {
  const rawJson = typeof input?.rawJson === 'string' ? input.rawJson : '';
  const jpegBase64 = typeof input?.jpegBase64 === 'string' ? input.jpegBase64 : '';
  if (!rawJson.trim() || !jpegBase64.trim()) {
    throw new Error('[factCheck] persistFloatingOverlayFactCheck: missing rawJson or jpegBase64');
  }
  let o;
  try {
    o = JSON.parse(rawJson);
  } catch {
    throw new Error('[factCheck] persistFloatingOverlayFactCheck: invalid JSON');
  }
  const label = String(o.label ?? '').toLowerCase();
  const det =
    label === 'ai_generated' || label === 'fake'
      ? 'ai_generated'
      : label === 'real' || label === 'authentic'
        ? 'authentic'
        : 'uncertain';
  let conf01 = Number(o.confidence);
  if (!Number.isFinite(conf01)) conf01 = 0.5;
  if (conf01 > 1.0001) conf01 = Math.max(0, Math.min(1, conf01 / 100));
  conf01 = Math.max(0, Math.min(1, conf01));
  const confPct = Math.round(conf01 * 100);
  const insightsPayload = {
    summary: typeof o.summary === 'string' ? o.summary : '',
    reasoning: Array.isArray(o.reasoning) ? o.reasoning.filter((x) => typeof x === 'string').map((x) => x.trim()) : [],
    detectedArtifacts: Array.isArray(o.detectedArtifacts)
      ? o.detectedArtifacts.filter((x) => typeof x === 'string').map((x) => x.trim())
      : [],
    recommendation: typeof o.recommendation === 'string' ? o.recommendation : undefined,
    displayLabel: typeof o.displayLabel === 'string' ? o.displayLabel : undefined,
    detectionSource: 'floating_overlay',
  };
  const insightsJson = serializeFactCheckInsights(insightsPayload);
  const dir = await getFactChecksDirectoryUri();
  const name = generateUniqueMediaFilename('floating.jpg', 'image');
  const dest = `${dir}${name}`;
  await FileSystem.writeAsStringAsync(dest, jpegBase64, {
    encoding: FileSystem.EncodingType.Base64,
  });
  let size = null;
  try {
    const fi = await FileSystem.getInfoAsync(dest, { size: true });
    if (fi.exists && typeof fi.size === 'number') size = fi.size;
  } catch {
    // ignore
  }
  const processingMs = Number(o.processingTimeMs);
  const processingTime = Number.isFinite(processingMs) ? processingMs / 1000 : null;
  return insertFactCheck({
    mediaUri: dest,
    mediaType: 'image',
    mediaName: `Floating screen · ${new Date().toISOString().slice(0, 19)}`,
    mediaSize: size,
    predictionLabel: detectionResultToPredictionLabel(det),
    confidence: confPct,
    frameCount: 1,
    processingTime,
    createdAt: new Date().toISOString(),
    insightsJson,
  });
}

/**
 * @param {string | number} id
 * @returns {Promise<object | null>}
 */
export async function getFactCheckById(id) {
  return runSerializedDb(async () => {
    await ensureDatabaseReady();
    const db = await getDatabase();
    const n = Number(id);
    if (!Number.isFinite(n) || n < 1) return null;
    const row = await db.getFirstAsync(
      `SELECT id, media_uri, media_type, media_name, media_size, prediction_label, confidence, frame_count, processing_time, insights_json, created_at
     FROM fact_checks WHERE id = ?`,
      sanitizeSqlBindings([Math.floor(n)]),
    );
    return row ?? null;
  });
}

export async function getFactCheckHistory(opts = {}) {
  return runSerializedDb(async () => {
    await ensureDatabaseReady();
    const db = await getDatabase();
    const limit = Number(opts.limit);
    const safeLimit =
      Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 5000) : 500;

    const rows = await db.getAllAsync(
      `SELECT id, media_uri, media_type, media_name, media_size, prediction_label, confidence, frame_count, processing_time, insights_json, created_at
     FROM fact_checks
     ORDER BY datetime(created_at) DESC, id DESC
     LIMIT ?`,
      sanitizeSqlBindings([safeLimit]),
    );

    return /** @type {NonNullable<typeof rows>} */ (rows ?? []);
  });
}

/**
 * Per-frame rows for a video fact check (e.g. detail / debug UI).
 * @param {number} factCheckId
 */
export async function getVideoFrameResults(factCheckId) {
  return runSerializedDb(async () => {
    await ensureDatabaseReady();
    const db = await getDatabase();
    if (!Number.isFinite(factCheckId) || factCheckId < 1) {
      return [];
    }
    const rows = await db.getAllAsync(
      `SELECT id, fact_check_id, frame_uri, frame_index, frame_timestamp, prediction_label, confidence, created_at
     FROM video_frames
     WHERE fact_check_id = ?
     ORDER BY frame_index ASC`,
      sanitizeSqlBindings([factCheckId]),
    );
    return /** @type {NonNullable<typeof rows>} */ (rows ?? []);
  });
}

export async function deleteFactCheck(id) {
  if (!Number.isFinite(id) || id < 1) {
    if (__DEV__) {
      console.warn('[factCheckService] deleteFactCheck skipped: invalid id', id);
    }
    return;
  }
  return runSerializedDb(async () => {
    await ensureDatabaseReady();
    const db = await getDatabase();

    const frameRows = await db.getAllAsync(
      'SELECT frame_uri FROM video_frames WHERE fact_check_id = ?',
      sanitizeSqlBindings([id]),
    );
    const main = await db.getFirstAsync(
      'SELECT media_uri FROM fact_checks WHERE id = ?',
      sanitizeSqlBindings([id]),
    );
    if (!main) return;

    for (const fr of frameRows ?? []) {
      const u = /** @type {{ frame_uri?: string }} */ (fr).frame_uri;
      await safeDeleteMediaFile(u);
    }

    await db.runAsync('DELETE FROM fact_checks WHERE id = ?', sanitizeSqlBindings([id]));

    const uri = /** @type {{ media_uri?: string }} */ (main).media_uri;
    await safeDeleteMediaFile(uri);
  });
}

export async function clearFactCheckHistory() {
  return runSerializedDb(async () => {
    await ensureDatabaseReady();
    const db = await getDatabase();

    const vf = await db.getAllAsync('SELECT frame_uri FROM video_frames');
    const fc = await db.getAllAsync('SELECT media_uri FROM fact_checks');
    const legacy = await db.getAllAsync('SELECT image_uri AS media_uri FROM uploaded_fact_checks');

    for (const r of vf ?? []) {
      await safeDeleteMediaFile(/** @type {{ frame_uri: string }} */ (r).frame_uri);
    }
    for (const r of fc ?? []) {
      await safeDeleteMediaFile(/** @type {{ media_uri: string }} */ (r).media_uri);
    }
    for (const r of legacy ?? []) {
      await safeDeleteMediaFile(/** @type {{ media_uri: string }} */ (r).media_uri);
    }

    await db.runAsync('DELETE FROM video_frames');
    await db.runAsync('DELETE FROM fact_checks');
    await db.runAsync('DELETE FROM uploaded_fact_checks');
  });
}

async function safeDeleteMediaFile(uri) {
  if (!uri || typeof uri !== 'string') return;
  if (!uri.includes('fact_checks/')) {
    return;
  }
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (info.exists) {
      await FileSystem.deleteAsync(uri, { idempotent: true });
    }
  } catch (e) {
    console.warn('[factCheck] could not delete file', uri, e);
  }
}
