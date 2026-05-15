/**
 * Video detection: combine per-frame scores (local TFLite-style + backend forensic refinement).
 */

/** Frames strictly above this P(AI) count toward the fast high-AI rule. */
export const PIPELINE_HIGH_AI_PERCENT = 85;
/** How many ultra-high AI frames trigger final AI verdict. */
export const PIPELINE_HIGH_AI_FRAME_THRESHOLD = 2;

/** Medium-high bar: many frames ≥ this ⇒ likely synthetic (ratio rule). */
export const PIPELINE_MED_AI_PERCENT = 65;

export type PipelineFrameSignal = {
  /** Effective estimated P(AI) after local + optional backend (0–100). */
  effectiveAiPercent: number;
};

export type PipelineAggregationResult = {
  /** User-facing shorthand for routing / UI badges. */
  verdictLabel: 'AI' | 'Authentic' | 'Ambiguous';
  /** Mean effective P(AI) across frames when the triple-high rule does not fire. */
  weightedAverageAiPercent: number;
  /** Frames with effective P(AI) strictly greater than {@link PIPELINE_HIGH_AI_PERCENT}. */
  tripleHighAiFrameCount: number;
};

/**
 * - ≥ {@link PIPELINE_HIGH_AI_FRAME_THRESHOLD} frames with P(AI) {@literal >} {@link PIPELINE_HIGH_AI_PERCENT} → **AI**
 * - OR ≥ 40% of frames with P(AI) ≥ {@link PIPELINE_MED_AI_PERCENT} and mean ≥ 48 → **AI**
 * - OR one frame ≥ 92% P(AI) and mean ≥ 45 → **AI**
 * - Else mean vs {@link PIPELINE_AGGREGATION_AI_WEIGHTED_THRESHOLD} / {@link PIPELINE_AUTHENTIC_MAX_MEAN_AI}
 */
export const PIPELINE_AGGREGATION_AI_WEIGHTED_THRESHOLD = 38;
export const PIPELINE_AUTHENTIC_MAX_MEAN_AI = 32;

export function aggregatePipelineFrames(frames: PipelineFrameSignal[]): PipelineAggregationResult {
  if (!frames.length) {
    return {
      verdictLabel: 'Ambiguous',
      weightedAverageAiPercent: 50,
      tripleHighAiFrameCount: 0,
    };
  }

  const n = frames.length;
  const tripleHighAiFrameCount = frames.filter((f) => f.effectiveAiPercent > PIPELINE_HIGH_AI_PERCENT).length;
  if (tripleHighAiFrameCount >= PIPELINE_HIGH_AI_FRAME_THRESHOLD) {
    const weightedAverageAiPercent = frames.reduce((s, f) => s + f.effectiveAiPercent, 0) / n;
    return { verdictLabel: 'AI', weightedAverageAiPercent, tripleHighAiFrameCount };
  }

  const medCount = frames.filter((f) => f.effectiveAiPercent >= PIPELINE_MED_AI_PERCENT).length;
  const medRatio = medCount / n;

  const weightedAverageAiPercent = frames.reduce((s, f) => s + f.effectiveAiPercent, 0) / n;

  if (medRatio >= 0.4 && weightedAverageAiPercent >= 48) {
    return { verdictLabel: 'AI', weightedAverageAiPercent, tripleHighAiFrameCount };
  }

  const maxPct = Math.max(...frames.map((f) => f.effectiveAiPercent));
  if (maxPct >= 92 && weightedAverageAiPercent >= 45) {
    return { verdictLabel: 'AI', weightedAverageAiPercent, tripleHighAiFrameCount };
  }

  let verdictLabel: PipelineAggregationResult['verdictLabel'];
  if (weightedAverageAiPercent >= PIPELINE_AGGREGATION_AI_WEIGHTED_THRESHOLD) {
    verdictLabel = 'AI';
  } else if (weightedAverageAiPercent <= PIPELINE_AUTHENTIC_MAX_MEAN_AI && medRatio < 0.12) {
    verdictLabel = 'Authentic';
  } else {
    verdictLabel = 'Ambiguous';
  }

  return { verdictLabel, weightedAverageAiPercent, tripleHighAiFrameCount };
}
