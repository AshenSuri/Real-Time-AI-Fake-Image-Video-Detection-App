/**
 * Orchestrates probe → extract → cloud batch (/api/predict-video) or hybrid per-frame classify → aggregate → cleanup.
 */

import { resizeFrameForDetection } from '../../utils/resizeFrameForDetection';
import * as FileSystem from 'expo-file-system/legacy';
import {
  VIDEO_PIPELINE_SERIAL_CLASSIFY_CONCURRENCY,
  DEFAULT_CLASSIFY_CONCURRENCY,
} from '../../utils/videoFramePlan';
import type { ImageClassificationResult } from '../../detection/DetectionEngineInterface';
import { aggregateVideoFrameResults } from './videoAggregationService';
import { aggregatePipelineFrames } from '../../services/videoAggregationService';
import {
  createVideoSession,
  insertVideoSessionFrame,
  updateVideoSessionCompleted,
} from '../../database/videoDetectionDb';
import { deleteFrameFiles } from './frameExtractionService';
import { getResolvedApiBaseUrl } from '../../config/apiBaseUrl';
import { predictVideoBatchFromFrames, verifyVideoAuthenticityFromFrames } from '../../services/backendApiService';
import { mapPredictVideoApiToAggregate } from './mapPredictVideoResponse';
import type { PredictVideoFrameResult } from './predictVideoApiTypes';
import {
  validateVideoInputForScreening,
  SCREENING_MAX_DURATION_MS,
} from './services/videoInputValidation';
import { extractFiveScreeningFramesShuffled } from './services/videoFrameExtractionService';
import { runVideoForensicPreprocessor } from './services/videoForensicPreprocessor';
import type {
  VideoFrameAnalysisResult,
  VideoDetectionAggregate,
  VideoProcessingOptions,
  VideoProcessingProgress,
} from './types';
import type { AuthenticVideoVerificationResponse } from './authenticityVerificationTypes';
import type { ClientForensicVideoSummary } from './services/hybridForensicTypes';

function mapBatchFrameToSessionFields(f: PredictVideoFrameResult) {
  const localDetectionResult =
    f.label === 'likely_ai_generated'
      ? 'ai_generated'
      : f.label === 'authentic'
        ? 'authentic'
        : 'uncertain';
  const localConfidence = Math.round(Math.min(98, Math.max(35, f.confidence * 100)));
  const localAiPercent =
    f.label === 'likely_ai_generated'
      ? Math.round(Math.min(98, Math.max(55, 58 + f.confidence * 40)))
      : f.label === 'suspicious'
        ? Math.round(Math.min(88, Math.max(38, 40 + f.confidence * 32)))
        : f.label === 'authentic'
          ? Math.round(Math.max(4, Math.min(42, 36 - f.confidence * 28)))
          : Math.round(Math.min(62, Math.max(38, 48 + (f.confidence - 0.5) * 28)));
  const backendIsAi =
    f.label === 'likely_ai_generated' ? true : f.label === 'authentic' ? false : null;
  return {
    localDetectionResult,
    localConfidence,
    localAiPercent,
    backendIsAi,
    backendConfidence: localConfidence,
    backendReasoning: [...f.reasons, ...f.visualSignals].filter(Boolean).slice(0, 6).join(' · ') || null,
    effectiveAiPercent: localAiPercent,
  };
}

/**
 * Cloud-first path: five sampled frames (shuffled order) → POST /api/predict-video.
 */
async function processVideoDetectionCloudBatch(
  videoUri: string,
  options: VideoProcessingOptions,
): Promise<VideoDetectionAggregate> {
  const { signal, onProgress, persistVideoSession } = options;
  void options.sampling;
  const analysisStarted = Date.now();

  const report = (p: Partial<VideoProcessingProgress>) => {
    onProgress?.({
      stage: p.stage ?? 'analyze',
      current: p.current ?? 0,
      total: p.total ?? 0,
      message: p.message,
    });
  };

  report({ stage: 'prepare', current: 0, total: 1, message: 'Preparing video…' });
  if (signal?.aborted) throw new Error('ABORTED');

  const validated = await validateVideoInputForScreening(videoUri);
  if (!validated.ok) {
    throw new Error(`VIDEO_INPUT_INVALID|${validated.message}`);
  }

  report({ stage: 'extract', current: 0, total: 5, message: 'Extracting frames…' });
  const pack = await extractFiveScreeningFramesShuffled(videoUri);
  if (pack.durationMs > SCREENING_MAX_DURATION_MS) {
    throw new Error(
      `VIDEO_INPUT_INVALID|Clip is too long; trim to under ${Math.round(SCREENING_MAX_DURATION_MS / 60_000)} minutes.`,
    );
  }

  const chosen: { uri: string; timestampMs: number; slotIndex: number }[] = [];
  for (const s of pack.selectedFrames) {
    const kept = await filterInformativeFrames([{ uri: s.uri, timestampMs: s.timestampMs }]);
    if (kept.length) {
      chosen.push({ uri: kept[0]!.uri, timestampMs: kept[0]!.timestampMs, slotIndex: s.slotIndex });
    }
  }
  if (chosen.length < 2) {
    throw new Error(
      'VIDEO_SCREENING_EXTRACT_FAILED Could not extract enough usable frames. Try MP4 H.264 + AAC.',
    );
  }

  report({ stage: 'select', current: chosen.length, total: chosen.length, message: 'Selecting frames…' });

  const tempUris: string[] = [];
  let sessionId: string | null = null;
  if (persistVideoSession !== false) {
    try {
      sessionId = await createVideoSession(videoUri);
    } catch {
      sessionId = null;
    }
  }

  try {
    const resizedPairs: { uri: string; timestampMs: number; frameIndex: number }[] = [];
    for (const slot of chosen) {
      if (signal?.aborted) throw new Error('ABORTED');
      tempUris.push(slot.uri);
      let resizedUri: string;
      try {
        resizedUri = await resizeFrameForDetection(slot.uri);
        tempUris.push(resizedUri);
      } catch {
        resizedUri = slot.uri;
      }
      resizedPairs.push({
        uri: resizedUri,
        timestampMs: slot.timestampMs,
        frameIndex: slot.slotIndex,
      });
    }

    report({
      stage: 'upload',
      current: 0,
      total: resizedPairs.length,
      message: 'Preparing frames for analysis…',
    });

    const payload = resizedPairs.map((p) => ({
      frameIndex: p.frameIndex,
      timestampMs: p.timestampMs,
      localImageUri: p.uri,
    }));

    for (let i = 0; i < payload.length; i++) {
      if (signal?.aborted) throw new Error('ABORTED');
      report({
        stage: 'upload',
        current: i + 1,
        total: payload.length,
        message: `Preparing frame ${i + 1} / ${payload.length}…`,
      });
    }

    report({
      stage: 'analyze',
      current: 0,
      total: 1,
      message: 'Local forensic preprocessing…',
    });
    let clientForensicSummary: ClientForensicVideoSummary | null = null;
    try {
      const chronological = [...resizedPairs]
        .sort((a, b) => a.timestampMs - b.timestampMs)
        .map((p) => ({ uri: p.uri, timestampMs: p.timestampMs, slotIndex: p.frameIndex }));
      clientForensicSummary = await runVideoForensicPreprocessor(chronological);
    } catch (e) {
      if (__DEV__) {
        console.warn('[processVideoDetectionCloudBatch] videoForensicPreprocessor failed', e);
      }
    }

    report({
      stage: 'analyze',
      current: 0,
      total: 1,
      message: 'Analyzing frames…',
    });

    const api = await predictVideoBatchFromFrames(payload, signal, {
      videoId: pack.videoId,
      videoMetadata: { durationMs: pack.durationMs },
    });

    report({ stage: 'analyze', current: 1, total: 2, message: 'Authenticity forensic analysis…' });
    let authenticVideoVerification: AuthenticVideoVerificationResponse | null = null;
    if (payload.length >= 2) {
      try {
        authenticVideoVerification = await verifyVideoAuthenticityFromFrames(payload, signal, {
          videoId: pack.videoId,
          videoMetadata: { durationMs: pack.durationMs },
          clientForensicSummary: clientForensicSummary ?? undefined,
        });
      } catch (e) {
        if (__DEV__) {
          console.warn('[processVideoDetectionCloudBatch] verify-video-authenticity failed', e);
        }
      }
    }

    report({ stage: 'aggregate', current: 1, total: 1, message: 'Combining results…' });

    const sampleTs = chosen.map((c) => c.timestampMs);
    const aggregate = mapPredictVideoApiToAggregate(api, pack.durationMs, sampleTs);
    aggregate.authenticVideoVerification = authenticVideoVerification;
    aggregate.screeningArtifacts = {
      videoId: pack.videoId,
      extractedFrames: pack.extractedFrames.map((e) => ({ timestampMs: e.timestampMs, slotIndex: e.slotIndex })),
      selectedFrames: chosen.map((e) => ({ timestampMs: e.timestampMs, slotIndex: e.slotIndex })),
    };
    if (aggregate.analysis_quality) {
      aggregate.analysis_quality.analysis_duration_ms = Date.now() - analysisStarted;
    }

    if (sessionId) {
      for (const fr of api.frameResults) {
        const m = mapBatchFrameToSessionFields(fr);
        await insertVideoSessionFrame({
          sessionId,
          frameIndex: fr.frameIndex,
          timestampMs: fr.timestampMs,
          localDetectionResult: m.localDetectionResult,
          localConfidence: m.localConfidence,
          localAiPercent: m.localAiPercent,
          usedBackend: true,
          backendIsAi: m.backendIsAi,
          backendConfidence: m.backendConfidence,
          backendReasoning: m.backendReasoning,
          effectiveAiPercent: m.effectiveAiPercent,
        }).catch(() => {});
      }
      await updateVideoSessionCompleted({
        sessionId,
        finalVerdict: aggregate.videoVerdict ?? aggregate.final_result,
        confidenceScore: aggregate.confidence,
      }).catch(() => {});
    }

    report({ stage: 'persist', current: 1, total: 1, message: 'Saving result…' });

    report({ stage: 'done', current: chosen.length, total: chosen.length, message: 'Analysis complete.' });
    return aggregate;
  } finally {
    await deleteFrameFiles(tempUris);
  }
}

function mapToFrameResult(
  frameIndex: number,
  timestampMs: number,
  classification: ImageClassificationResult,
): VideoFrameAnalysisResult {
  const { detectionResult, confidence, explanation, source, videoFrameForensics: vf } = classification;
  let aiProbabilityPercent =
    detectionResult === 'ai_generated'
      ? confidence
      : detectionResult === 'authentic'
        ? 100 - confidence
        : 50;
  if (typeof vf?.ai_probability_percent === 'number' && Number.isFinite(vf.ai_probability_percent)) {
    aiProbabilityPercent = Math.max(0, Math.min(100, Math.round(vf.ai_probability_percent)));
  }

  return {
    frameIndex,
    timestampMs,
    detectionResult,
    confidence,
    aiProbabilityPercent,
    explanation: explanation?.trim(),
    source,
    frame_class: vf?.frame_class,
    internal_class: vf?.internal_class,
    detected_subject_type: vf?.detected_subject_type,
  };
}

function aiPercentFallback(classification: ImageClassificationResult): number {
  return classification.detectionResult === 'ai_generated'
    ? classification.confidence
    : classification.detectionResult === 'authentic'
      ? 100 - classification.confidence
      : 50;
}

/** Drop likely black / corrupt thumbs (very small on disk). */
async function filterInformativeFrames(
  frames: { uri: string; timestampMs: number }[],
): Promise<{ uri: string; timestampMs: number }[]> {
  const out: { uri: string; timestampMs: number }[] = [];
  for (const f of frames) {
    try {
      const info = await FileSystem.getInfoAsync(f.uri);
      const size = info.exists && 'size' in info && typeof info.size === 'number' ? info.size : 0;
      if (size >= 1800) out.push(f);
    } catch {
      out.push(f);
    }
  }
  return out.length ? out : frames;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      if (signal?.aborted) return;
      const i = next++;
      results[i] = await fn(items[i]!, i);
    }
  }

  const n = Math.min(Math.max(1, concurrency), Math.max(1, items.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return results;
}

function mergeAggregateWithPipeline(
  base: VideoDetectionAggregate,
  pipeline: ReturnType<typeof aggregatePipelineFrames>,
): VideoDetectionAggregate {
  const final_result: VideoDetectionAggregate['final_result'] =
    pipeline.verdictLabel === 'AI'
      ? 'ai_generated'
      : pipeline.verdictLabel === 'Authentic'
        ? 'authentic'
        : 'uncertain';

  /** For copy only — do not replace {@link base.ai_probability_percent} or {@link base.confidence} (avoids duplicating the same % as two metrics). */
  const wavgRounded = Math.round(Math.max(0, Math.min(100, pipeline.weightedAverageAiPercent)));

  const pipelineNote = `\nPipeline rules: >${/* keep in sync with PIPELINE_HIGH_AI_PERCENT in client */ 85}% P(AI) frames → ${pipeline.tripleHighAiFrameCount}; weighted mean P(AI) → ${pipeline.weightedAverageAiPercent.toFixed(1)}%.`;

  return {
    ...base,
    final_result,
    explanation: `${base.explanation}${pipelineNote}`.trim(),
    forensic_summary:
      `${base.forensic_summary ?? ''} · Pipeline: ${pipeline.verdictLabel} (mean AI ${wavgRounded}%)`,
  };
}

/**
 * Full video analysis pipeline (bounded memory; hybrid runs frames serially for stable progress).
 */
export async function processVideoDetection(
  videoUri: string,
  options: VideoProcessingOptions,
): Promise<VideoDetectionAggregate> {
  const {
    classifyFrame,
    classifyLocalOnly,
    refineVideoFrameWithBackend,
    persistVideoSession,
    signal,
    onProgress,
    sampling,
    preferCloudBatchVideo,
    fallbackToHybridOnBatchError,
  } = options;
  void sampling;

  const hasApi = Boolean(getResolvedApiBaseUrl());
  if (hasApi && preferCloudBatchVideo !== false) {
    try {
      return await processVideoDetectionCloudBatch(videoUri, options);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === 'ABORTED') throw e;
      if (fallbackToHybridOnBatchError === false) throw e;
      if (__DEV__) {
        console.warn('[processVideoDetection] /api/predict-video failed; falling back to per-frame pipeline:', msg);
      }
    }
  }

  const hybrid = typeof classifyLocalOnly === 'function';
  const analysisStarted = Date.now();

  const report = (p: Partial<VideoProcessingProgress>) => {
    onProgress?.({
      stage: p.stage ?? 'analyze',
      current: p.current ?? 0,
      total: p.total ?? 0,
      message: p.message,
    });
  };

  report({ stage: 'prepare', current: 0, total: 1, message: 'Preparing video…' });
  if (signal?.aborted) throw new Error('ABORTED');

  const validated = await validateVideoInputForScreening(videoUri);
  if (!validated.ok) {
    throw new Error(`VIDEO_INPUT_INVALID|${validated.message}`);
  }

  report({ stage: 'extract', current: 0, total: 5, message: 'Extracting frames…' });
  const pack = await extractFiveScreeningFramesShuffled(videoUri);
  if (pack.durationMs > SCREENING_MAX_DURATION_MS) {
    throw new Error(
      `VIDEO_INPUT_INVALID|Clip is too long; trim to under ${Math.round(SCREENING_MAX_DURATION_MS / 60_000)} minutes.`,
    );
  }

  const frames: { uri: string; timestampMs: number; slotIndex: number }[] = [];
  for (const s of pack.selectedFrames) {
    const kept = await filterInformativeFrames([{ uri: s.uri, timestampMs: s.timestampMs }]);
    if (kept.length) {
      frames.push({ uri: kept[0]!.uri, timestampMs: kept[0]!.timestampMs, slotIndex: s.slotIndex });
    }
  }
  if (frames.length < 2) {
    throw new Error(
      'VIDEO_SCREENING_EXTRACT_FAILED Could not extract enough usable frames. Try MP4 H.264 + AAC.',
    );
  }

  report({
    stage: 'select',
    current: frames.length,
    total: frames.length,
    message: 'Selecting frames…',
  });

  const tempUris: string[] = [];
  const concurrency = hybrid ? VIDEO_PIPELINE_SERIAL_CLASSIFY_CONCURRENCY : DEFAULT_CLASSIFY_CONCURRENCY;

  let sessionId: string | null = null;
  if (hybrid && persistVideoSession !== false) {
    try {
      sessionId = await createVideoSession(videoUri);
    } catch {
      sessionId = null;
    }
  }

  try {
    report({ stage: 'analyze', current: 0, total: frames.length, message: `Analyzing frames…` });

    const effectiveAiPercents: number[] = [];

    const frameResults = (
      await mapWithConcurrency(
        frames,
        concurrency,
        async (f, i) => {
          if (signal?.aborted) throw new Error('ABORTED');
          report({
            stage: 'analyze',
            current: i + 1,
            total: frames.length,
            message: hybrid
              ? `Analyzing frames… ${i + 1} / ${frames.length}`
              : `Analyzing frames… ${i + 1} / ${frames.length}`,
          });

          const { uri: thumbUri, timestampMs, slotIndex } = f;
          tempUris.push(thumbUri);

          let resizedUri: string;
          try {
            resizedUri = await resizeFrameForDetection(thumbUri);
            tempUris.push(resizedUri);
          } catch {
            resizedUri = thumbUri;
          }

          let classification: ImageClassificationResult;
          let localResult: ImageClassificationResult | undefined;
          let usedBackend = false;

          if (hybrid && classifyLocalOnly) {
            localResult = await classifyLocalOnly(resizedUri);
            classification = localResult;
            /** Local models often output high “authentic” confidence on AI video — always run cloud frame forensics when configured. */
            if (refineVideoFrameWithBackend) {
              try {
                classification = await refineVideoFrameWithBackend(resizedUri);
                usedBackend = true;
              } catch {
                classification = localResult;
              }
            }
          } else {
            classification = await classifyFrame(resizedUri);
            localResult = classification;
          }

          const localAiPercent = aiPercentFallback(localResult!);
          /** Never let a lax local score hide AI signals once cloud ran — max(local, cloud P(AI)). */
          const effectiveAiPercent =
            usedBackend ? Math.max(localAiPercent, aiPercentFallback(classification)) : aiPercentFallback(classification);
          effectiveAiPercents.push(effectiveAiPercent);

          if (sessionId && localResult) {
            const backendIsAi =
              usedBackend &&
              (classification.detectionResult === 'ai_generated'
                ? true
                : classification.detectionResult === 'authentic'
                  ? false
                  : null);
            await insertVideoSessionFrame({
              sessionId,
              frameIndex: slotIndex,
              timestampMs,
              localDetectionResult: localResult.detectionResult,
              localConfidence: localResult.confidence,
              localAiPercent,
              usedBackend,
              backendIsAi,
              backendConfidence: usedBackend ? classification.confidence : null,
              backendReasoning: usedBackend ? (classification.explanation ?? null) : null,
              effectiveAiPercent,
            }).catch(() => {});
          }

          return mapToFrameResult(slotIndex, timestampMs, classification);
        },
        signal,
      )
    ).filter(Boolean);

    report({ stage: 'aggregate', current: 1, total: 1, message: 'Combining results…' });
    const aggregate = aggregateVideoFrameResults(
      frameResults,
      pack.durationMs,
      frames.map((x) => x.timestampMs),
    );
    if (aggregate.analysis_quality) {
      aggregate.analysis_quality.analysis_duration_ms = Date.now() - analysisStarted;
    }

    const pipeline = aggregatePipelineFrames(effectiveAiPercents.map((effectiveAiPercent) => ({ effectiveAiPercent })));
    const mergedBase = mergeAggregateWithPipeline(aggregate, pipeline);
    const merged: VideoDetectionAggregate = {
      ...mergedBase,
      screeningArtifacts: {
        videoId: pack.videoId,
        extractedFrames: pack.extractedFrames.map((e) => ({ timestampMs: e.timestampMs, slotIndex: e.slotIndex })),
        selectedFrames: frames.map((e) => ({ timestampMs: e.timestampMs, slotIndex: e.slotIndex })),
      },
    };

    if (sessionId) {
      await updateVideoSessionCompleted({
        sessionId,
        finalVerdict: merged.final_result,
        confidenceScore: merged.confidence,
      }).catch(() => {});
    }

    report({ stage: 'done', current: frames.length, total: frames.length, message: 'Analysis complete.' });
    return merged;
  } finally {
    await deleteFrameFiles(tempUris);
  }
}
