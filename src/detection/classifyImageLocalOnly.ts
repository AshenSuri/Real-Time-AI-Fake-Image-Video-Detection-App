/**
 * On-device-first classification: skips cloud `/api/predict-image`.
 * Used by the video pipeline before optional `/api/predict-video-frame` refinement.
 */

import type { ImageClassificationResult } from './DetectionEngineInterface';
import { finalizeImageClassification } from './classificationUtils';
import type { ClassifyImagePipelineDeps } from './classifyImagePipeline';
import { localDetectFrame } from './localDetectFrame';

function withLocalSource(
  r: ImageClassificationResult,
  source: 'local_tflite' | 'simulation',
): ImageClassificationResult {
  return { ...r, source };
}

export async function classifyImageLocalOnly(
  localUri: string,
  deps: ClassifyImagePipelineDeps,
): Promise<ImageClassificationResult> {
  const localFrame = await localDetectFrame(localUri);
  if (localFrame) {
    return finalizeImageClassification(withLocalSource(localFrame, 'local_tflite'));
  }

  if (deps.classifyTflite) {
    try {
      const local = await deps.classifyTflite(localUri);
      return finalizeImageClassification(withLocalSource(local, 'local_tflite'));
    } catch (e) {
      if (__DEV__) {
        console.warn('[classifyImageLocalOnly] TFLite failed, using simulation:', e);
      }
    }
  }

  const sim = await deps.classifySimulation(localUri);
  return finalizeImageClassification(withLocalSource(sim, 'simulation'));
}
