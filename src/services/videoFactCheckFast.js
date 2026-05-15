/**
 * Production video fact-check: timeline-aware sampling, parallel extract/classify,
 * soft + extended time budget, minimum frames before a reliable verdict.
 */

import * as FileSystem from 'expo-file-system/legacy';
import { extractLimitedFrames } from './extractLimitedFrames';
import { resizeFrameForModel } from '../utils/resizeFrameForModel';
import { probeVideoDurationMs } from '../utils/probeVideoDurationMs';
import { logVideoFactCheck } from '../utils/videoFactCheckDebugLog';
import { buildInsightsFromClassification } from '../utils/factCheckInsights';
import {
  MIN_FRAMES_FOR_RELIABLE_VERDICT,
  HARD_ANALYSIS_CEILING_MS,
  continuationBudgetMs,
  timelineCoveragePercent,
  buildVideoAnalysisPlan,
} from '../utils/videoFramePlan';

/** Back-compat export: planner upper bound (short clips use ~8 frames). */
export const VIDEO_FAST_MAX_FRAMES = 12;
export const VIDEO_FAST_LONG_DURATION_MS = 30_000;
/** @deprecated Use per-session plan softTimeoutMs; kept for logging / imports. */
export const VIDEO_FAST_TIMEOUT_MS = 120_000;
export const VIDEO_FAST_HIGH_CONF_THRESHOLD = 85;

/**
 * @typedef {{ predictionLabel: 'REAL' | 'FAKE' | 'UNCERTAIN'; confidence: number; timestampMs?: number }} FastFramePrediction
 */

/**
 * @typedef {{
 *   framesProcessed: number;
 *   framesRequiredMinimum: number;
 *   plannedFrames: number;
 *   timelineCoveragePercent: number;
 *   reliabilityScore: number;
 *   timeoutOccurred: boolean;
 *   analysisDurationMs: number;
 *   lowFrameReliability: boolean;
 * }} VideoAnalysisQuality
 */

function uniqueOrderedUris(uris) {
  const seen = new Set();
  const out = [];
  for (const u of uris) {
    if (typeof u !== 'string' || !u) continue;
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

async function safeUnlink(uri) {
  if (!uri || typeof uri !== 'string') return;
  const isBlob =
    uri.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function';
  if (isBlob) {
    try {
      URL.revokeObjectURL(uri);
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    /* ignore */
  }
}

function labelFromDetection(result) {
  if (result === 'authentic') return 'REAL';
  if (result === 'ai_generated') return 'FAKE';
  return 'UNCERTAIN';
}

function frameAiScore(p) {
  if (p.predictionLabel === 'FAKE') return typeof p.confidence === 'number' ? p.confidence : 50;
  if (p.predictionLabel === 'REAL') return 100 - (typeof p.confidence === 'number' ? p.confidence : 50);
  return 50;
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  if (!s.length) return 0;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * @param {number[]} scores
 * @param {number[]} indices
 */
function keepNonOutlierIndices(scores, indices) {
  if (scores.length < 8) return indices;
  const med = median(scores);
  const devs = scores.map((x) => Math.abs(x - med));
  const mad = median(devs) || 1;
  const keep = [];
  for (let i = 0; i < scores.length; i++) {
    if (Math.abs(scores[i] - med) <= 2.8 * mad) keep.push(indices[i]);
  }
  return keep.length >= Math.max(4, Math.floor(indices.length * 0.5)) ? keep : indices;
}

/**
 * Weighted vote + outlier-resistant AI score; UNCERTAIN if below min frames.
 *
 * @param {FastFramePrediction[]} results
 * @param {{
 *   plannedFrames: number;
 *   timestampsMs: number[];
 *   durationMs: number;
 *   timedOut: boolean;
 *   cancelled: boolean;
 *   analysisDurationMs: number;
 * }} meta
 */
export function combineFastFrameResults(results, meta = {}) {
  if (!results.length) {
    throw new Error('[videoFactCheckFast] No frame results — cannot combine.');
  }

  const {
    plannedFrames = results.length,
    timestampsMs = [],
    durationMs = 10_000,
    timedOut = false,
    cancelled = false,
    analysisDurationMs = 0,
  } = meta ?? {};

  const n = results.length;
  const lowFrameReliability = n < MIN_FRAMES_FOR_RELIABLE_VERDICT;

  const scores = results.map(frameAiScore);
  const idx = results.map((_, i) => i);
  const keptIdx = keepNonOutlierIndices(scores, idx);
  const filtered = keptIdx.map((i) => results[i]);
  const usable =
    filtered.length >= Math.max(2, Math.ceil(results.length * 0.4)) ? filtered : results;

  const weight = (r) => Math.sqrt((typeof r.confidence === 'number' ? r.confidence : 50) / 100 + 0.06);

  /** @type {Record<'REAL' | 'FAKE' | 'UNCERTAIN', number>} */
  const tally = { REAL: 0, FAKE: 0, UNCERTAIN: 0 };
  for (const r of usable) {
    tally[r.predictionLabel] += weight(r);
  }

  /** Suspicious = AI-leaning frames */
  const suspiciousCount = results.filter((r) => r.predictionLabel === 'FAKE').length;
  const suspiciousRatio = suspiciousCount / n;

  /** Weighted mean AI probability */
  let sumW = 0;
  let sumAi = 0;
  for (const r of usable) {
    const w = weight(r);
    sumW += w;
    sumAi += frameAiScore(r) * w;
  }
  const meanAi = sumW > 0 ? sumAi / sumW : 50;

  /** Temporal label consistency (1 = all same label) */
  const labels = results.map((r) => r.predictionLabel);
  const uniqLabels = new Set(labels);
  const labelConsistency = 1 - (uniqLabels.size - 1) / 2; /** rough 0–1 */

  let predictionLabel = 'UNCERTAIN';
  let confidence = Math.round(Math.max(meanAi, 100 - meanAi));

  if (lowFrameReliability) {
    predictionLabel = 'UNCERTAIN';
    confidence = Math.min(45, confidence);
  } else {
    const order = ['REAL', 'FAKE', 'UNCERTAIN'];
    let best = -1;
    let winner = 'UNCERTAIN';
    for (const k of order) {
      if (tally[k] > best) {
        best = tally[k];
        winner = k;
      }
    }
    /** Require a clear margin before calling FAKE (ties favor REAL / lower false positives). */
    const tf = tally.FAKE - tally.REAL;
    const denom = tally.FAKE + tally.REAL + 0.01;
    if (winner === 'FAKE' && tf < 0.52 * denom) {
      predictionLabel = suspiciousRatio >= 0.52 ? 'FAKE' : 'UNCERTAIN';
    } else if (winner === 'REAL' && -tf < 0.52 * denom) {
      predictionLabel = suspiciousRatio <= 0.22 ? 'REAL' : 'UNCERTAIN';
    } else {
      predictionLabel = winner;
    }

    const winners = usable.filter((r) => r.predictionLabel === predictionLabel);
    if (winners.length) {
      const confAvg =
        winners.reduce((s, r) => s + (typeof r.confidence === 'number' ? r.confidence : 0), 0) / winners.length;
      confidence = Math.round(confAvg);
    } else {
      /** Per-frame labels are only REAL/FAKE — aggregate UNCERTAIN has no direct members */
      confidence = Math.round(Math.min(54, Math.max(38, Math.abs(meanAi - 50) + 38)));
    }
    if (predictionLabel === 'UNCERTAIN') confidence = Math.min(confidence, 55);
  }

  const maxAiSignal = scores.length ? Math.max(...scores) : 0;

  /** Do not report confident REAL if we never finished planned frames (biased partial sample). */
  if (timedOut && n < plannedFrames && predictionLabel === 'REAL') {
    predictionLabel = 'UNCERTAIN';
    confidence = Math.min(confidence, 46);
  }

  /**
   * Several FAKE-ish frames with strong AI scores: do not let one lucky REAL frame win.
   * Thresholds are conservative so real camera video is not flipped on a single borderline frame.
   */
  if (
    predictionLabel === 'REAL' &&
    suspiciousCount > 0 &&
    maxAiSignal >= 72 &&
    (suspiciousCount >= 2 || suspiciousRatio >= 0.38)
  ) {
    predictionLabel = suspiciousRatio >= 0.48 ? 'FAKE' : 'UNCERTAIN';
    confidence = Math.round(
      suspiciousRatio >= 0.48 ? Math.min(92, Math.max(meanAi + 6, 64)) : Math.min(confidence, 52),
    );
  }

  /** Weak FAKE: few frames flagged or modest confidence → prefer UNCERTAIN (reduces false accusations on real video). */
  if (predictionLabel === 'FAKE' && suspiciousRatio < 0.4 && confidence < 70) {
    predictionLabel = 'UNCERTAIN';
    confidence = Math.min(52, confidence);
  }

  const coverage = timelineCoveragePercent(timestampsMs.length ? timestampsMs : results.map((r) => r.timestampMs ?? 0), durationMs);

  let reliabilityScore = 0;
  reliabilityScore += Math.min(38, (n / Math.max(MIN_FRAMES_FOR_RELIABLE_VERDICT, 1)) * 28);
  reliabilityScore += Math.min(32, coverage * 0.32);
  reliabilityScore += Math.min(18, labelConsistency * 18);
  if (suspiciousRatio > 0 && suspiciousRatio < 1) reliabilityScore += 5;
  if (timedOut && n < plannedFrames * 0.55) reliabilityScore -= 12;
  if (cancelled) reliabilityScore -= 20;
  if (lowFrameReliability) reliabilityScore = Math.min(reliabilityScore, 38);
  reliabilityScore = Math.max(0, Math.min(100, Math.round(reliabilityScore)));

  /** @type {VideoAnalysisQuality} */
  const analysisQuality = {
    framesProcessed: n,
    framesRequiredMinimum: MIN_FRAMES_FOR_RELIABLE_VERDICT,
    plannedFrames,
    timelineCoveragePercent: coverage,
    reliabilityScore,
    timeoutOccurred: timedOut,
    analysisDurationMs,
    lowFrameReliability,
  };

  const pool =
    predictionLabel === 'UNCERTAIN' ? results : results.filter((r) => r.predictionLabel === predictionLabel);
  const usePool = pool.length ? pool : results;
  const reasoningAgg = [];
  const artifactsAgg = [];
  const seenR = new Set();
  const seenA = new Set();
  for (const r of usePool) {
    for (const x of r.reasoning || []) {
      const t = String(x).trim();
      if (t && !seenR.has(t)) {
        seenR.add(t);
        reasoningAgg.push(t);
        if (reasoningAgg.length >= 14) break;
      }
    }
    if (reasoningAgg.length >= 14) break;
  }
  for (const r of usePool) {
    for (const x of r.detectedArtifacts || []) {
      const t = String(x).trim();
      if (t && !seenA.has(t)) {
        seenA.add(t);
        artifactsAgg.push(t);
        if (artifactsAgg.length >= 14) break;
      }
    }
    if (artifactsAgg.length >= 14) break;
  }
  let aiSummary = '';
  for (const r of usePool) {
    if (typeof r.aiSummary === 'string' && r.aiSummary.trim()) {
      aiSummary = r.aiSummary.trim();
      break;
    }
  }
  let recommendation = '';
  for (const r of usePool) {
    if (typeof r.recommendation === 'string' && r.recommendation.trim()) {
      recommendation = r.recommendation.trim();
      break;
    }
  }

  return {
    predictionLabel,
    confidence,
    frameCount: n,
    analysisQuality,
    aiSummary,
    reasoning: reasoningAgg,
    detectedArtifacts: artifactsAgg,
    recommendation: recommendation || undefined,
    /** Extra for logging */
    suspiciousFrameRatio: Math.round(suspiciousRatio * 100),
    meanAiProbabilityPercent: Math.round(meanAi),
  };
}

/** @deprecated Use planner via processVideoFast; kept for tests / imports */
export function getOptimizedFrameTimestamps(durationMs) {
  const plan = buildVideoAnalysisPlan({ durationMs });
  return plan.timestampsMs;
}

async function extractOneStamp(candidates, stamp) {
  for (const cand of candidates) {
    try {
      const batch = await extractLimitedFrames(cand, [stamp]);
      if (batch[0]?.uri) {
        return { uri: batch[0].uri, timestampMs: typeof batch[0].timestampMs === 'number' ? batch[0].timestampMs : stamp };
      }
    } catch (e) {
      console.warn('[processVideoFast] extract candidate failed', stamp, cand?.slice?.(0, 48), e);
    }
  }
  return null;
}

/**
 * Dynamic per-call timeout: share remaining wall budget across pending work,
 * but always allow enough ms for capped cloud (+ fallback simulation) per frame.
 */
const CLASSIFY_CLOUD_YIELD_MS = 58_000;

async function classifyWithDynamicBudget(classifyImage, localUri, budgetMs) {
  const ms = Math.min(95_000, Math.max(CLASSIFY_CLOUD_YIELD_MS, Math.floor(budgetMs)));
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      reject(Object.assign(new Error('Frame classify timeout'), { code: 'FRAME_TIMEOUT' }));
    }, ms);
    classifyImage(localUri).then(
      (r) => {
        clearTimeout(t);
        resolve(r);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function sessionDeadlineMs(startedAtMs, plan, predictionsCount) {
  const softEnd = startedAtMs + plan.softTimeoutMs;
  const extended = startedAtMs + plan.softTimeoutMs + continuationBudgetMs(plan);
  const underMin = predictionsCount < MIN_FRAMES_FOR_RELIABLE_VERDICT;
  const softOrExt = underMin ? Math.max(softEnd, extended) : softEnd;
  return Math.min(startedAtMs + HARD_ANALYSIS_CEILING_MS, Math.max(softOrExt, startedAtMs + 65_000));
}

/**
 * @param {{
 *   videoUri?: string;
 *   videoUriCandidates?: string[];
 *   durationMs: number;
 *   fileSizeBytes?: number | null;
 *   classifyImage: (localUri: string) => Promise<import('../detection').ImageClassificationResult>;
 *   signal?: AbortSignal;
 *   startedAtMs?: number;
 *   onProgress?: (ev: {
 *     stage: 'extract' | 'process' | 'finalize';
 *     current: number;
 *     total: number;
 *   }) => void;
 * }} opts
 */
export async function processVideoFast(opts) {
  const {
    videoUri,
    videoUriCandidates,
    durationMs,
    fileSizeBytes = null,
    classifyImage,
    signal,
    startedAtMs = Date.now(),
    onProgress,
  } = opts;

  const extractionUris = uniqueOrderedUris(
    videoUriCandidates?.length ? videoUriCandidates : videoUri ? [videoUri] : [],
  );
  if (!extractionUris.length) {
    throw new Error('[processVideoFast] No video URIs provided for extraction');
  }

  let effectiveDurationMs =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 10_000;
  try {
    const probed = await probeVideoDurationMs(extractionUris);
    if (probed != null && Number.isFinite(probed) && probed > 250) {
      effectiveDurationMs = probed;
    }
  } catch {
    /* keep */
  }

  const plan = buildVideoAnalysisPlan({
    durationMs: effectiveDurationMs,
    fileSizeBytes,
  });
  const timestamps = plan.timestampsMs;
  const total = timestamps.length;
  const concExtract = plan.thumbExtractConcurrency;
  const concClassify = plan.classifyConcurrency;

  logVideoFactCheck('fast.ready', {
    candidates: extractionUris.map((u) => String(u).slice(0, 96)),
    effectiveDurationMs,
    plannedFrames: total,
    softTimeoutMs: plan.softTimeoutMs,
    profiling: plan.profiling,
    elapsedMs: Date.now() - startedAtMs,
  });

  /** @type {FastFramePrediction[]} */
  const framePredictions = [];

  let extractMiss = 0;
  let thumbExtracted = 0;
  let resizeFail = 0;
  let classifyFail = 0;
  let timedOut = false;

  const getDeadline = () => sessionDeadlineMs(startedAtMs, plan, framePredictions.length);
  const pastBudget = () => Date.now() >= getDeadline();

  /** Stage 1: extract thumbnails in concurrent chunks */
  /** @type {{ uri: string; timestampMs: number }[]} */
  const thumbs = [];
  for (let c = 0; c < timestamps.length; c += concExtract) {
    if (signal?.aborted) break;
    if (pastBudget()) {
      timedOut = true;
      break;
    }
    const chunk = timestamps.slice(c, c + concExtract);
    const part = await Promise.all(chunk.map((stamp) => extractOneStamp(extractionUris, stamp)));
    for (const p of part) {
      if (p?.uri) {
        thumbs.push(p);
        thumbExtracted += 1;
      } else extractMiss += 1;
    }
    const done = Math.min(c + concExtract, timestamps.length);
    onProgress?.({ stage: 'extract', current: done, total });
  }

  /** Stage 2+3: resize + classify with worker pool */
  let nextIdx = 0;
  let stopEarly = false;

  function countStrongFake(arr) {
    return arr.filter((r) => r.predictionLabel === 'FAKE' && r.confidence >= VIDEO_FAST_HIGH_CONF_THRESHOLD).length;
  }
  function countStrongReal(arr) {
    return arr.filter((r) => r.predictionLabel === 'REAL' && r.confidence >= VIDEO_FAST_HIGH_CONF_THRESHOLD).length;
  }
  function countSuspicious(arr) {
    return arr.filter((r) => r.predictionLabel === 'FAKE').length;
  }

  async function worker() {
    while (!stopEarly && nextIdx < thumbs.length) {
      if (signal?.aborted) return;

      const i = nextIdx++;
      if (i >= thumbs.length) return;
      if (stopEarly) return;

      const thumbEntry = thumbs[i];
      if (!thumbEntry) continue;
      const { uri: thumb, timestampMs: stamp } = thumbEntry;

      let resized = null;
      try {
        resized = await resizeFrameForModel(thumb);
      } catch (e) {
        console.warn('[processVideoFast] resize failed', e);
        resizeFail += 1;
      }
      await safeUnlink(thumb);

      if (!resized) continue;

      if (signal?.aborted) {
        await safeUnlink(resized);
        return;
      }

      if (
        Date.now() >= startedAtMs + HARD_ANALYSIS_CEILING_MS ||
        (pastBudget() && framePredictions.length >= MIN_FRAMES_FOR_RELIABLE_VERDICT)
      ) {
        timedOut = pastBudget();
        if (timedOut || Date.now() >= startedAtMs + HARD_ANALYSIS_CEILING_MS) stopEarly = true;
        await safeUnlink(resized);
        continue;
      }

      const roughlyLeft = Math.max(1, total - framePredictions.length);
      const budgetLeft = Math.max(0, getDeadline() - Date.now());
      const share = Math.max(1500, budgetLeft / roughlyLeft);

      onProgress?.({
        stage: 'process',
        current: Math.min(total, framePredictions.length + 1),
        total,
      });

      try {
        const classification = await classifyWithDynamicBudget(classifyImage, resized, share);
        await safeUnlink(resized);

        const predLabel = labelFromDetection(classification.detectionResult);
        const predConf = typeof classification.confidence === 'number' ? classification.confidence : 0;
        const ins = buildInsightsFromClassification(classification);
        framePredictions.push({
          predictionLabel: predLabel,
          confidence: predConf,
          timestampMs: stamp,
          aiSummary: ins.summary,
          reasoning: ins.reasoning,
          detectedArtifacts: ins.detectedArtifacts,
          recommendation: ins.recommendation,
        });

        logVideoFactCheck('frame.classified', {
          idx: framePredictions.length,
          predictionLabel: predLabel,
          confidence: predConf,
          stamp,
        });

        if (
          framePredictions.length >= Math.min(8, total) &&
          framePredictions.length >= MIN_FRAMES_FOR_RELIABLE_VERDICT
        ) {
          const nf = countStrongFake(framePredictions);
          const nr = countStrongReal(framePredictions);
          if (nf >= Math.ceil(framePredictions.length * 0.55)) stopEarly = true;
          else if (nr >= Math.ceil(framePredictions.length * 0.65) && countSuspicious(framePredictions) === 0)
            stopEarly = true;
        }
      } catch (e) {
        classifyFail += 1;
        const code = /** @type {{ code?: string }} */ (e).code;
        if (code === 'FRAME_TIMEOUT') timedOut = true;
        console.warn('[processVideoFast] classify failed', e);
        await safeUnlink(resized);
      }
    }
  }

  const workers = Array.from({ length: Math.min(concClassify, Math.max(1, thumbs.length)) }, () => worker());
  await Promise.all(workers);

  if (signal?.aborted) timedOut = timedOut || pastBudget();

  onProgress?.({ stage: 'finalize', current: total, total });

  const processingTimeSec = (Date.now() - startedAtMs) / 1000;
  timedOut = timedOut || (pastBudget() && framePredictions.length < total);

  logVideoFactCheck('fast.done', {
    plannedFrames: total,
    predictions: framePredictions.length,
    processingTimeSec,
    timedOut,
    cancelled: !!signal?.aborted,
    debug: { extractMiss, thumbOk: thumbExtracted, resizeFail, classifyFail },
  });

  const analysisDurationMs = Date.now() - startedAtMs;

  return {
    framePredictions,
    processingTimeSec,
    timedOut,
    cancelled: !!signal?.aborted,
    plannedFrames: total,
    timestampsMs: timestamps,
    effectiveDurationMs,
    plan,
    analysisDurationMs,
    debug: {
      extractMiss,
      thumbOk: thumbExtracted,
      resizeFail,
      classifyFail,
    },
  };
}
