/**
 * Placeholder for on-device TensorFlow Lite (or CoreML) per-frame classification.
 *
 * Later: decode RGB tensor from `frameUri`, run `Interpreter.run()`, map logits → ImageClassificationResult.
 * For now: return `null` so callers skip this path gracefully.
 */

import type { ImageClassificationResult } from './DetectionEngineInterface';

/** @returns `null` = not wired; implement in a native dev build alongside `TFLiteDetectionEngine`. */
export async function localDetectFrame(_frameUri: string): Promise<ImageClassificationResult | null> {
  return null;
}
