/**
 * Hybrid authenticity pipeline — client-side CV proxies (not OpenCV binaries on device).
 * Metrics are heuristic; never treated as ground truth.
 */

export const HYBRID_FORENSIC_PIPELINE_VERSION = 1 as const;

/** Compact payload POSTed with `/api/verify-video-authenticity` (keeps request small). */
export type ClientForensicVideoSummary = {
  v: typeof HYBRID_FORENSIC_PIPELINE_VERSION;
  framesAnalyzed: number;
  /** Mean pairwise temporal similarity of downscaled luminance (0–1). */
  temporalCoherence01: number;
  /** Mean best-block-shift magnitude between consecutive frames (pixels, ~downscaled space). */
  opticalFlowMagMean: number;
  opticalFlowMagStd: number;
  /** Stability of central ROI luminance across time (0–1 = stable). */
  centralStability01: number;
  /** Inverse normalized variance of edge energy across frames (0–1). */
  edgeStability01: number;
  /** Laplacian variance proxy — higher often correlates with natural micro-texture (0–1 scaled). */
  laplacianNoise01: number;
  /** Lower histogram peakiness → often heavier compression / re-encode (0–1). */
  compressionHistogram01: number;
  /** Mean cosine-ish similarity between consecutive frame luminance vectors (0–1). */
  pairSimilarity01: number;
  /** High values → irregular vertical band flicker / warp risk (0–1). */
  verticalBandJitterRisk01: number;
  limitations: string[];
};

/** Full breakdown for UI (server may echo + merge). */
export type HybridForensicScoresBreakdown = {
  temporalConsistency: number;
  facialStability: number;
  motionRealism: number;
  opticalForensics: number;
  objectStability: number;
  environmentalRealism: number;
  gptReasoningConfidence?: number;
  weightedSupport01: number;
};
