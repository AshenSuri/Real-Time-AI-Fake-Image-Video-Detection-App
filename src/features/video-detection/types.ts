/**
 * Video authenticity module — shared types (cloud + local frame pipeline).
 */

import type { DetectionResult, DetectionSource } from '../../store/detectionStore';
import type { VideoScreeningVerdict } from './predictVideoApiTypes';
import type { AiVideoParameterAnalysis } from './aiVideoParameterAnalysisTypes';
import type { AuthenticVideoVerificationResponse } from './authenticityVerificationTypes';

/** Per sampled frame after classification. */
export type VideoFrameAnalysisResult = {
  frameIndex: number;
  timestampMs: number;
  detectionResult: DetectionResult;
  /** Winning-class confidence 0–100. */
  confidence: number;
  /** Estimated P(AI) for this frame — prefers server forensic `ai_probability_percent` when present. */
  aiProbabilityPercent: number;
  explanation?: string;
  source?: DetectionSource;
  /** From `/api/predict-video-frame` forensic JSON (when cloud path). */
  frame_class?: string;
  detected_subject_type?: string;
  internal_class?: string;
};

export type VideoOverallRiskLevel = 'low' | 'moderate' | 'high' | 'critical';

export type VideoTimelineMarker = {
  timestampMs: number;
  label: VideoScreeningVerdict;
  severity: 'high' | 'medium';
  note: string;
  frameIndex: number;
};

/** Five-frame pipeline metadata (persisted for audit / UI). */
export type VideoScreeningArtifacts = {
  videoId: string;
  extractedFrames: { timestampMs: number; slotIndex: number }[];
  selectedFrames: { timestampMs: number; slotIndex: number }[];
};

export type VideoAnalysisQualitySummary = {
  frames_processed: number;
  frames_required_minimum: number;
  timeline_coverage_percent: number;
  reliability_score: number;
  timeout_occurred: boolean;
  analysis_duration_ms: number;
  low_frame_reliability: boolean;
};

/** Aggregated output after all frames processed. */
export type VideoDetectionAggregate = {
  /** Video length used for sampling (ms). */
  duration_ms: number;
  final_result: DetectionResult;
  /** Best-effort consensus internal class from frames (worst plausible class). */
  internal_class?: string;
  dominant_subject_type?: string;
  source_context?: string;
  compression_warning?: string;
  /** Frames with aiProbabilityPercent ≥ 70. */
  ai_frame_count: number;
  /** Frames with aiProbabilityPercent ≥ 50. */
  suspicious_frame_count: number;
  ai_probability_percent: number;
  confidence: number;
  total_frames_analyzed: number;
  frame_results: VideoFrameAnalysisResult[];
  explanation: string;
  overall_risk_level: VideoOverallRiskLevel;
  /** Lower = more consistent across frames (0–1 scale). */
  temporal_consistency_score: number;
  /** Reliability / sampling quality (fact-check parity). */
  analysis_quality?: VideoAnalysisQualitySummary;
  /** Bands aggregate reliability for UI (orthogonal to numeric analysis_quality score). */
  reliability_band?: 'LOW' | 'MEDIUM' | 'HIGH';
  /** Human-readable forensic line. */
  forensic_summary?: string;
  /** Placeholder for future segment-based UI; coarse bucket labels. */
  suspicious_segments?: { start_ms: number; end_ms: number; note: string }[];
  /** When set, UI may show four-way screening verdict (from /api/predict-video). */
  videoVerdict?: VideoScreeningVerdict;
  /** Server aggregate confidence 0–1 (parallel to {@link confidence} percent). */
  confidence01?: number;
  riskFactors?: string[];
  limitations?: string[];
  /** Verbatim cloud screening summary (POST /api/predict-video). */
  screeningSummary?: string;
  /** Top-level authenticity cues from the cloud aggregate. */
  screeningAuthenticitySignals?: string[];
  timelineMarkers?: VideoTimelineMarker[];
  /** Short copy shown near results; emphasizes probabilistic limits. */
  uncertaintyNotice?: string;
  usedCloudBatchEndpoint?: boolean;
  screeningArtifacts?: VideoScreeningArtifacts;
  /** Structured scene/subject/camera/lighting/quality from cloud batch (merged on server). */
  parameterAnalysis?: AiVideoParameterAnalysis | null;
  /**
   * Optional forensic read: does sampled content resemble natural camera capture?
   * From POST /api/verify-video-authenticity — probabilistic only.
   */
  authenticVideoVerification?: AuthenticVideoVerificationResponse | null;
};

export type VideoSamplingConfig = {
  /** Hard cap on number of frames (memory / latency). */
  maxFrames: number;
  /** Minimum spacing between samples in ms (except very short clips). */
  minIntervalMs: number;
  /** Target total wall budget hint (optional, for UI only). */
  targetMaxDurationMs?: number;
};

export const DEFAULT_VIDEO_SAMPLING: VideoSamplingConfig = {
  maxFrames: 24,
  minIntervalMs: 1000,
};

export type VideoProcessingProgress = {
  stage:
    | 'prepare'
    | 'probe'
    | 'extract'
    | 'select'
    | 'upload'
    | 'analyze'
    | 'aggregate'
    | 'persist'
    | 'done'
    | 'error';
  current: number;
  total: number;
  message?: string;
};

export type VideoProcessingOptions = {
  sampling?: Partial<VideoSamplingConfig>;
  signal?: AbortSignal;
  onProgress?: (p: VideoProcessingProgress) => void;
  /**
   * Classify one frame (JPEG file URI). Use when not using {@link classifyLocalOnly}.
   */
  classifyFrame: (localFrameUri: string) => Promise<import('../../detection/DetectionEngineInterface').ImageClassificationResult>;
  /** Skips `/api/predict-image`; paired with optional {@link refineVideoFrameWithBackend} for Gemini frame refine. */
  classifyLocalOnly?: (localFrameUri: string) => Promise<import('../../detection/DetectionEngineInterface').ImageClassificationResult>;
  /** `/api/predict-video-frame` (or compat) when local confidence &lt; 70 or uncertain. */
  refineVideoFrameWithBackend?: (localFrameUri: string) => Promise<import('../../detection/DetectionEngineInterface').ImageClassificationResult>;
  /** When true (default), writes `video_sessions` + per-frame rows during hybrid runs. */
  persistVideoSession?: boolean;
  /**
   * When API base URL is set, prefer one POST /api/predict-video batch (recommended).
   * Falls back to per-frame hybrid when {@link fallbackToHybridOnBatchError} is true and the batch fails.
   */
  preferCloudBatchVideo?: boolean;
  /** Default true when {@link preferCloudBatchVideo} is enabled. */
  fallbackToHybridOnBatchError?: boolean;
};
