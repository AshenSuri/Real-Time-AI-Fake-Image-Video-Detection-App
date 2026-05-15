/**
 * Two-class head: index 0 = P(ai_generated), index 1 = P(authentic) after any softmax.
 * Binary verdict only: always `authentic` vs `ai_generated` (argmax). No "uncertain" in the classification path.
 */

import type { DetectionResult, DetectionSource } from '../store/detectionStore';
import type { ImageClassificationLabel, ImageClassificationResult } from './DetectionEngineInterface';

export function normalizeConfidenceToPercent(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  if (raw >= 0 && raw <= 1) return Math.round(raw * 100);
  return Math.round(Math.max(0, Math.min(100, raw)));
}

/**
 * Map API/local `uncertain` or legacy rows to a binary class. Uses raw probs when present; otherwise prefers authentic.
 */
export function coerceUncertainToBinary(
  result: DetectionResult,
  raw?: { aiGenerated: number; authentic: number },
): DetectionResult {
  if (result !== 'uncertain') return result;
  if (raw && Number.isFinite(raw.aiGenerated) && Number.isFinite(raw.authentic)) {
    return raw.aiGenerated > raw.authentic ? 'ai_generated' : 'authentic';
  }
  return 'authentic';
}

/** Binary-only pipeline output + refreshed label — preserves server `uncertain` when probabilities absent. */
export function finalizeImageClassification(r: ImageClassificationResult): ImageClassificationResult {
  if (r.detectionResult === 'uncertain') {
    const hasProbs =
      r.rawProbabilities &&
      (Number.isFinite(r.rawProbabilities.aiGenerated) || Number.isFinite(r.rawProbabilities.authentic));
    if (!hasProbs) {
      const label: ImageClassificationLabel =
        r.label === 'Inconclusive' || r.label === 'Authentic' || r.label === 'AI detected' ? r.label : 'Inconclusive';
      return label === r.label ? r : { ...r, label };
    }
  }
  const binary = coerceUncertainToBinary(r.detectionResult, r.rawProbabilities);
  if (binary === r.detectionResult && r.label === detectionResultDisplayLabel(binary)) return r;
  return {
    ...r,
    detectionResult: binary,
    label: detectionResultDisplayLabel(binary),
  };
}

export function detectionSourceDisplayLabel(source: DetectionSource): string {
  switch (source) {
    case 'cloud_api':
      return 'Cloud AI';
    case 'local_tflite':
      return 'Local AI';
    case 'simulation':
      return 'Simulation';
    case 'floating_overlay':
      return 'Floating overlay';
  }
}

export function softmax2(a: number, b: number): [number, number] {
  const m = Math.max(a, b);
  const ea = Math.exp(a - m);
  const eb = Math.exp(b - m);
  const s = ea + eb;
  return [ea / s, eb / s];
}

export function looksLikeProbabilities(p0: number, p1: number): boolean {
  return p0 >= 0 && p1 >= 0 && p0 + p1 <= 1.01 && p0 + p1 >= 0.98;
}

/** Rounds to whole percent, e.g. 0.886 → 89, 0.599 → 60. */
export function winningConfidencePercent(pAi: number, pAuth: number): number {
  return Math.round(Math.max(pAi, pAuth) * 100);
}

/** Pick the stronger class (ties → authentic, conservative for “AI detected”). */
export function classifyFromTwoProbabilities(
  pAi: number,
  pAuth: number,
  _thresholds?: { ai?: number; auth?: number },
): DetectionResult {
  void _thresholds;
  return pAi > pAuth ? 'ai_generated' : 'authentic';
}

export function detectionResultDisplayLabel(result: DetectionResult): ImageClassificationLabel {
  if (result === 'uncertain') return 'Inconclusive';
  return result === 'ai_generated' ? 'AI detected' : 'Authentic';
}
