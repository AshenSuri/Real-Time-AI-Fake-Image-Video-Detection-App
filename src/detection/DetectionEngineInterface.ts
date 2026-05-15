/**
 * Detection engine contract. UI and state layer talk only to this interface.
 * Swap implementation (simulation vs real model) without changing UI.
 */

import type { DetectionStatus, DetectionResult, DetectionSource } from '../store/detectionStore';

export interface DetectionStatusSnapshot {
  status: DetectionStatus;
  confidence: number;
  lastResult: DetectionResult | null;
}

/** Human-readable label for UI APIs — binary + inconclusive for video forensics. */
export type ImageClassificationLabel = 'Authentic' | 'AI detected' | 'Inconclusive';

export interface ImageClassificationResult {
  label: ImageClassificationLabel;
  /** Winning-class probability as whole-number percent 0–100 (rounded). */
  confidence: number;
  /** Present for native TFLite / simulation probability heads. */
  rawProbabilities?: { aiGenerated: number; authentic: number };
  /** Store / navigation wire-up. */
  detectionResult: DetectionResult;
  /** Cloud short explanation when `source === 'cloud_api'` (trusted server-generated text only). */
  explanation?: string;
  /** Inference path used for this image (pipeline may set cloud → local fallback). */
  source?: DetectionSource;
  /** Populated for `/api/predict-video-frame` (Gemini forensic JSON). */
  videoFrameForensics?: {
    frame_class?: string;
    internal_class?: string;
    detected_subject_type?: string;
    ai_probability_percent?: number;
    compression_warning?: string;
  };
  /** Cloud-only structured screening (4-way verdict) from `/api/predict-image`. */
  cloudImageScreening?: {
    verdict: 'authentic' | 'suspicious' | 'likely_ai_generated' | 'inconclusive';
    confidence01: number;
    summary: string;
    riskFactors: string[];
    authenticitySignals: string[];
    limitations: string[];
    model: string;
    pipelineLabel?: 'real' | 'ai_generated' | 'uncertain';
    fakeProbability?: number;
    realProbability?: number;
    reasoning?: string[];
    detectedArtifacts?: string[];
    recommendation?: string;
    displayLabel?: string;
  };
}

type SnapshotListener = (snapshot: DetectionStatusSnapshot) => void;

export interface DetectionEngineInterface {
  start(): Promise<void>;
  stop(): Promise<void>;
  getStatus(): DetectionStatusSnapshot;
  analyzeFrame?(frameRef?: unknown): Promise<{ result: DetectionResult; confidence: number }>;
  /** Classify a local image URI (e.g. file:// from ImagePicker). */
  classifyImage(localImageUri: string): Promise<ImageClassificationResult>;
  addListener(listener: SnapshotListener): () => void;
}
