/**
 * Parses two-class TFLite output. Tensor order (after any internal softmax):
 *   probabilities[0] = P(ai_generated)
 *   probabilities[1] = P(authentic)
 * Raw floats may be logits; if they do not look like probabilities, a 2-way softmax is applied.
 */

import type { ImageClassificationResult } from '../../../detection/DetectionEngineInterface';
import type { DetectionResult } from '../../../store/detectionStore';
import {
  classifyFromTwoProbabilities,
  detectionResultDisplayLabel,
  looksLikeProbabilities,
  softmax2,
  winningConfidencePercent,
} from '../../../detection/classificationUtils';

export function parseTwoClassSoftmax(outputBuffer: ArrayBufferLike): ImageClassificationResult {
  const out = new Float32Array(outputBuffer);
  if (out.length < 2) {
    throw new Error(`Inference parse failed: expected at least 2 outputs, got ${out.length}`);
  }

  let pAi = Number(out[0]);
  let pAuth = Number(out[1]);
  if (!Number.isFinite(pAi) || !Number.isFinite(pAuth)) {
    throw new Error('Inference parse failed: non-finite output values.');
  }

  if (looksLikeProbabilities(pAi, pAuth)) {
    const s = pAi + pAuth || 1;
    pAi /= s;
    pAuth /= s;
  } else {
    [pAi, pAuth] = softmax2(pAi, pAuth);
  }

  const detectionResult = classifyFromTwoProbabilities(pAi, pAuth);

  return {
    label: detectionResultDisplayLabel(detectionResult),
    confidence: winningConfidencePercent(pAi, pAuth),
    rawProbabilities: { aiGenerated: pAi, authentic: pAuth },
    detectionResult,
    source: 'local_tflite',
  };
}
