/**
 * Contract for POST /api/predict-video (batched frame screening).
 * AI media screening is probabilistic — these types describe model output, not ground truth.
 */

import type { AiVideoParameterAnalysis } from './aiVideoParameterAnalysisTypes';

export type VideoScreeningVerdict = 'authentic' | 'suspicious' | 'likely_ai_generated' | 'inconclusive';

/** One frame classification from the vision model (structured JSON). */
export type PredictVideoFrameResult = {
  frameIndex: number;
  timestampMs: number;
  label: VideoScreeningVerdict;
  /** Model self-reported certainty 0–1 (conservative calibration on server). */
  confidence: number;
  fakeProbability?: number;
  realProbability?: number;
  reasoning?: string[];
  detectedArtifacts?: string[];
  reasons: string[];
  visualSignals: string[];
  /** Populated when the backend sends explicit lists; else mirrors reasons. */
  riskFactors?: string[];
  authenticitySignals?: string[];
  observations: string[];
  parameterMatches: string[];
  aiIndicators: string[];
};

export type PredictVideoTimelineMarker = {
  timestampMs: number;
  label: VideoScreeningVerdict;
  /** Marker-level certainty 0–1 from the backend. */
  confidence: number;
  /** Present when the API sends extended markers; otherwise derived when mapping to UI. */
  frameIndex?: number;
  severity?: 'high' | 'medium';
  note?: string;
};

/** Top-level JSON returned by POST /api/predict-video. */
export type PredictVideoApiResponse = {
  verdict: VideoScreeningVerdict;
  pipelineLabel?: 'real' | 'ai_generated' | 'uncertain';
  /** Aggregated certainty 0–1 (never implied as 100% proof). */
  confidence: number;
  fakeProbability?: number;
  realProbability?: number;
  framesAnalyzed?: number;
  processingTimeMs?: number;
  fakeFrameCount?: number;
  realFrameCount?: number;
  uncertainFrameCount?: number;
  summary: string;
  riskFactors: string[];
  authenticitySignals: string[];
  limitations: string[];
  /** Merged scene/subject/camera/lighting/quality hints across sampled frames. */
  parameterAnalysis: AiVideoParameterAnalysis;
  frameResults: PredictVideoFrameResult[];
  timeline: PredictVideoTimelineMarker[];
  /** Vision model id string when provided by the backend. */
  model?: string;
  /** Aggregated from server batch response when present. */
  reasoning?: string[];
  detectedArtifacts?: string[];
  recommendation?: string;
  displayLabel?: string;
};
