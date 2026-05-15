/**
 * Adaptive video profiling & timeline sampling for production-style frame analysis.
 * Used by fast fact-check pipeline; sampling targets align with detection module.
 */

export const MIN_FRAMES_FOR_RELIABLE_VERDICT = 5;

export const VIDEO_PIPELINE_SERIAL_CLASSIFY_CONCURRENCY = 1;

/** Parallel thumbnail extractions (memory vs latency tradeoff). */
export const DEFAULT_THUMB_EXTRACT_CONCURRENCY = 4;

/** Parallel classifications of resized frames. */
export const DEFAULT_CLASSIFY_CONCURRENCY = 4;

/** Absolute wall-clock cap — prevents runaway waits on broken networks. */
export const HARD_ANALYSIS_CEILING_MS = 240_000;

/**
 * Minimum session time before we accept stopping without all planned frames,
 * unless we already have MIN_FRAMES_FOR_RELIABLE_VERDICT classifications.
 */
const MIN_SOFT_FLOOR_MS = 55_000;

export type VideoProfilingMeta = {
  durationMs: number;
  fileSizeBytes: number | null;
  fpsHint: number | null;
  widthHint: number | null;
  heightHint: number | null;
};

export type VideoAnalysisPlan = {
  profiling: VideoProfilingMeta;
  plannedFrames: number;
  timestampsMs: number[];
  softTimeoutMs: number;
  thumbExtractConcurrency: number;
  classifyConcurrency: number;
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** ≤10 s clips: sample every 1 s; longer: every 2 s (architecture plan). */
export const INTERVAL_SAMPLING_SHORT_VIDEO_MAX_MS = 10_000;
export const INTERVAL_SAMPLING_RATE_SHORT_MS = 1_000;
export const INTERVAL_SAMPLING_RATE_LONG_MS = 2_000;

/**
 * Evenly spaced timeline samples plus last-frame anchor.
 * @param durationMs Video length (ms).
 */
export function computeIntervalSamplingTimestamps(durationMs: number): number[] {
  const d = Math.max(0, Math.floor(Number.isFinite(durationMs) ? durationMs : 0));
  if (d <= 1) return [0];
  const step = d <= INTERVAL_SAMPLING_SHORT_VIDEO_MAX_MS ? INTERVAL_SAMPLING_RATE_SHORT_MS : INTERVAL_SAMPLING_RATE_LONG_MS;
  const out: number[] = [];
  for (let t = 0; t < d; t += step) {
    out.push(Math.min(t, d - 1));
  }
  const last = d - 1;
  if (out[out.length - 1] !== last) out.push(last);
  return [...new Set(out)].sort((a, b) => a - b);
}

/**
 * @param videoUri Reserved for callers (logging / parity with plan API); sampling is duration-only today.
 */
export function planIntervalSamplingTimestamps(videoUri: string | null | undefined, durationMs: number): number[] {
  void videoUri;
  return computeIntervalSamplingTimestamps(durationMs);
}

/** Short clips: fewer frames = lower cost + less noisy majority vote (align with 5–8 forensic sampling). */
const SHORT_CLIP_MAX_DURATION_MS = 60_000;
const SHORT_CLIP_TARGET_FRAMES = 8;
const SHORT_CLIP_MIN_FRAMES = 6;
/** Required timeline anchors for clips under {@link SHORT_CLIP_MAX_DURATION_MS}. */
const SHORT_CLIP_PERCENTILES = [
  0.05, 0.1, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.92, 0.97,
];

/**
 * Adaptive target frame count (capped for latency + stability):
 * Under 60s: 8 (min 6), medium (≤2m): 8–12, long (>2m): 12–18.
 */
export function targetFrameCountForDuration(durationMs: number): number {
  const d = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 10_000;
  if (d < SHORT_CLIP_MAX_DURATION_MS) {
    return SHORT_CLIP_TARGET_FRAMES;
  }
  if (d <= 120_000) {
    return clamp(Math.round(8 + ((d - SHORT_CLIP_MAX_DURATION_MS) / 60_000) * 4), 8, 12);
  }
  return clamp(Math.round(12 + Math.min(6, ((d - 120_000) / 240_000) * 6)), 12, 18);
}

function extraPercentilesForShortClipFill(targetTotal: number): number[] {
  const need = Math.max(0, targetTotal - SHORT_CLIP_PERCENTILES.length - 2); // −2 for 0/d−1 ends
  if (need <= 0) return [];
  /** Evenly spaced interior extras that avoid duplicating mandated anchors */
  const out: number[] = [];
  for (let i = 1; i <= need; i++) {
    out.push((i / (need + 1)) * 0.98);
  }
  return out;
}

/**
 * Soft timeout scales with workload; capped for UX.
 */
export function computeSoftTimeoutMs(plannedFrames: number): number {
  const pf = clamp(Math.floor(plannedFrames), 6, 30);
  return clamp(38_000 + pf * 7_500, MIN_SOFT_FLOOR_MS, 165_000);
}

/**
 * Extension when classified count is still below minimum at soft deadline.
 */
export function continuationBudgetMs(plan: Pick<VideoAnalysisPlan, 'softTimeoutMs' | 'plannedFrames'>): number {
  return Math.min(75_000, 28_000 + plan.plannedFrames * 2_000);
}

/**
 * Timeline-aware, sorted unique timestamps: endpoints + percentile anchors + even strata.
 */
export function computeTimelineTimestamps(durationMs: number, desiredCount: number): number[] {
  const d = Math.max(250, Math.floor(Number.isFinite(durationMs) ? durationMs : 1000));
  if (d < SHORT_CLIP_MAX_DURATION_MS) {
    return computeShortClipTimelineTimestamps(d, desiredCount);
  }
  let n = clamp(Math.floor(desiredCount), 6, 30);
  if (d < 2000) n = clamp(n, 4, 10);

  const minGap = clamp(
    Math.floor(d / Math.max(n * 2.5, 6)),
    50,
    Math.max(220, Math.floor(d / Math.max(n, 1))),
  );

  /** Even distribution */
  const even: number[] = [];
  for (let i = 0; i < n + 8; i++) {
    even.push(Math.min(Math.round((i / Math.max(n + 7, 1)) * (d - 1)), d - 1));
  }
  /** Additional anchors biased to beginning / middle / end (scene-ish coverage) */
  const pct =
    n >= 20 ? [0.03, 0.08, 0.14, 0.2, 0.34, 0.48, 0.56, 0.64, 0.74, 0.84, 0.93]
    : n >= 14 ? [0.05, 0.14, 0.28, 0.42, 0.55, 0.68, 0.82, 0.92]
    : [0.06, 0.2, 0.38, 0.55, 0.72, 0.88];
  const anchorTs = pct.map((p) => clamp(Math.round(p * (d - 1)), 0, d - 1));

  const set = new Set<number>([0, d - 1, ...anchorTs, ...even]);
  let merged = [...set].sort((a, b) => a - b);

  const spaced: number[] = [];
  let last = -Infinity;
  for (const t of merged) {
    if (spaced.length === 0 || t === 0 || t === d - 1 || t - last >= minGap) {
      spaced.push(t);
      last = t;
    }
  }
  if (!spaced.includes(0)) spaced.unshift(0);
  if (!spaced.includes(d - 1)) spaced.push(d - 1);
  merged = [...new Set(spaced)].sort((a, b) => a - b);

  while (merged.length > n) {
    let bestIdx = -1;
    let bestNeighborGap = Infinity;
    for (let i = 1; i < merged.length - 1; i++) {
      const lg = merged[i]! - merged[i - 1]!;
      const rg = merged[i + 1]! - merged[i]!;
      const score = lg + rg;
      /** Drop tightest clustering in the interior */
      if (merged[i] !== 0 && merged[i] !== d - 1 && score < bestNeighborGap) {
        bestNeighborGap = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    merged.splice(bestIdx, 1);
  }

  merged.sort((a, b) => a - b);
  if (!merged.length) merged.push(0);
  return merged.slice(0, n);
}

/**
 * Short social clips: mandated percentiles + fill toward ~8 samples (not 16).
 */
function computeShortClipTimelineTimestamps(d: number, desiredCount: number): number[] {
  const target = clamp(Math.floor(desiredCount), SHORT_CLIP_MIN_FRAMES, 12);
  const anchorTs = SHORT_CLIP_PERCENTILES.map((p) => clamp(Math.round(p * (d - 1)), 0, d - 1));
  const mandated = new Set<number>([0, d - 1, ...anchorTs]);
  const extras = extraPercentilesForShortClipFill(target).map((p) =>
    clamp(Math.round(p * (d - 1)), 0, d - 1),
  );
  const set = new Set<number>([0, d - 1, ...anchorTs, ...extras]);

  const minGap = clamp(
    Math.floor(d / Math.max(target * 2.2, 8)),
    40,
    Math.max(180, Math.floor(d / Math.max(target, 1))),
  );

  let merged = [...set].sort((a, b) => a - b);
  const spaced: number[] = [];
  let last = -Infinity;
  for (const t of merged) {
    if (spaced.length === 0 || t === 0 || t === d - 1 || t - last >= minGap) {
      spaced.push(t);
      last = t;
    }
  }
  if (!spaced.includes(0)) spaced.unshift(0);
  if (!spaced.includes(d - 1)) spaced.push(d - 1);
  merged = [...new Set(spaced)].sort((a, b) => a - b);

  /** Even fill if still short of target */
  let guard = 0;
  while (merged.length < target && guard++ < 48) {
    let bestGap = 0;
    let insertAt = 1;
    for (let i = 0; i < merged.length - 1; i++) {
      const gap = merged[i + 1]! - merged[i]!;
      if (gap > bestGap) {
        bestGap = gap;
        insertAt = i;
      }
    }
    if (bestGap < minGap * 1.2) break;
    const mid = Math.floor((merged[insertAt]! + merged[insertAt + 1]!) / 2);
    if (mid <= merged[insertAt]! || mid >= merged[insertAt + 1]!) break;
    merged.splice(insertAt + 1, 0, mid);
    merged = [...new Set(merged)].sort((a, b) => a - b);
  }

  while (merged.length > target) {
    let bestIdx = -1;
    let bestNeighborGap = Infinity;
    for (let i = 1; i < merged.length - 1; i++) {
      const lg = merged[i]! - merged[i - 1]!;
      const rg = merged[i + 1]! - merged[i]!;
      const score = lg + rg;
      const t = merged[i]!;
      if (!mandated.has(t) && score < bestNeighborGap) {
        bestNeighborGap = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    merged.splice(bestIdx, 1);
  }

  return merged.length ? merged : [0];
}

export function timelineCoveragePercent(timestampsMs: number[], durationMs: number): number {
  if (!timestampsMs.length || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  const mn = Math.min(...timestampsMs);
  const mx = Math.max(...timestampsMs);
  return clamp(Math.round(((mx - mn + 1) / durationMs) * 100), 0, 100);
}

export function buildVideoAnalysisPlan(opts: {
  durationMs: number;
  fileSizeBytes?: number | null;
  fpsHint?: number | null;
  widthHint?: number | null;
  heightHint?: number | null;
}): VideoAnalysisPlan {
  const durationMs =
    typeof opts.durationMs === 'number' && Number.isFinite(opts.durationMs) && opts.durationMs > 250
      ? opts.durationMs
      : 10_000;
  const planned = targetFrameCountForDuration(durationMs);
  const timestampsMs = computeTimelineTimestamps(durationMs, planned);
  const softTimeoutMs = computeSoftTimeoutMs(timestampsMs.length);
  const profiling: VideoProfilingMeta = {
    durationMs,
    fileSizeBytes: opts.fileSizeBytes ?? null,
    fpsHint: opts.fpsHint ?? null,
    widthHint: opts.widthHint ?? null,
    heightHint: opts.heightHint ?? null,
  };
  return {
    profiling,
    plannedFrames: timestampsMs.length,
    timestampsMs,
    softTimeoutMs,
    thumbExtractConcurrency: DEFAULT_THUMB_EXTRACT_CONCURRENCY,
    classifyConcurrency: DEFAULT_CLASSIFY_CONCURRENCY,
  };
}
