/**
 * Structured multi-step vision scoring: fake/real probabilities, thresholded labels,
 * strict JSON parsing. API keys are never logged from here.
 */

import {
  analyzeMediaWithVisionAI,
  finalizeVisionCoreFromModelObject,
  forensicUserPromptForFrame,
  ensureInsightBundle,
  tryExtractStructuredJsonObject,
  coerceReasoningArray,
} from './visionMediaAnalyze.mjs';

export { stripCodeFences, tryExtractStructuredJsonObject, coerceReasoningArray } from './visionMediaAnalyze.mjs';

/** Do not label as AI-generated below this fake probability (see applyProbabilityThresholds). */
export const FAKE_LABEL_MIN_PROB = 0.65;
/** Do not label as real below this real probability. */
export const REAL_LABEL_MIN_PROB = 0.65;

function clamp01(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return null;
  if (n > 1.0001) return Math.max(0, Math.min(1, n / 100));
  return Math.max(0, Math.min(1, n));
}

function strArr(v, max) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x) => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, max);
}

/** Fallback bullets when the model omits reasoning (API contract). */
export function buildFallbackReasoning(label) {
  const L = label === 'real' || label === 'ai_generated' ? label : 'uncertain';
  return ensureInsightBundle(L, {}).reasoning;
}

/**
 * @param {Record<string, unknown>} o
 */
export function parseStructuredVisionScores(o) {
  if (!o || typeof o !== 'object') return null;
  let fakeP = clamp01(o.fakeProbability ?? o.fake_probability ?? o.aiProbability ?? o.ai_probability);
  let realP = clamp01(o.realProbability ?? o.real_probability ?? o.authenticProbability);
  if (fakeP == null && realP != null) fakeP = Math.max(0, Math.min(1, 1 - realP));
  if (realP == null && fakeP != null) realP = Math.max(0, Math.min(1, 1 - fakeP));
  if (fakeP == null || realP == null) return null;
  const s = fakeP + realP;
  if (s > 1.02 && s > 0) {
    fakeP /= s;
    realP /= s;
  }
  const reasoning = coerceReasoningArray(o.reasoning ?? o.reasons ?? o.rationale, 14);
  const detectedArtifacts = strArr(
    o.detectedArtifacts ?? o.detected_artifacts ?? o.artifacts ?? o.riskFactors,
    14,
  );
  const summaryRaw = o.summary ?? o.explanation;
  const summary =
    typeof summaryRaw === 'string' && summaryRaw.trim() ? summaryRaw.trim().slice(0, 2000) : undefined;
  return { fakeProbability: fakeP, realProbability: realP, reasoning, detectedArtifacts, summary };
}

/**
 * Threshold logic: never force strong fake/real when probabilities are weak.
 * fakeProbability >= FAKE_LABEL_MIN_PROB and >= real → ai_generated;
 * realProbability >= REAL_LABEL_MIN_PROB and > fake → real; else uncertain.
 */
export function applyProbabilityThresholds(fakeP, realP) {
  const f = clamp01(fakeP) ?? 0.5;
  const r = clamp01(realP) ?? 0.5;
  if (f >= FAKE_LABEL_MIN_PROB && f >= r) {
    return { label: 'ai_generated', confidence: f, fakeProbability: f, realProbability: r };
  }
  if (r >= REAL_LABEL_MIN_PROB && r > f) {
    return { label: 'real', confidence: r, fakeProbability: f, realProbability: r };
  }
  return {
    label: 'uncertain',
    confidence: Math.max(f, r),
    fakeProbability: f,
    realProbability: r,
  };
}

export function structuredLabelToLegacyVerdict(label) {
  if (label === 'ai_generated') return 'likely_ai_generated';
  if (label === 'real') return 'authentic';
  return 'inconclusive';
}

export function structuredLabelToImageLegacyResult(label) {
  if (label === 'ai_generated') return 'ai_generated';
  if (label === 'real') return 'authentic';
  return 'uncertain';
}

/**
 * @param {{ result: string; confidence: number; explanation?: string }} prediction
 * @param {string} provider
 */
export function legacyBinaryToStructured(prediction, provider) {
  const confPct = Number(prediction.confidence);
  const c01 = Number.isFinite(confPct) ? (confPct > 1.0001 ? confPct / 100 : confPct) : 0.55;
  const safe = Math.max(0, Math.min(1, c01 > 1 ? c01 / 100 : c01));
  let fakeP = 0.5;
  let realP = 0.5;
  if (prediction.result === 'ai_generated') {
    fakeP = Math.min(0.92, Math.max(0.52, safe));
    realP = 1 - fakeP;
  } else if (prediction.result === 'authentic') {
    realP = Math.min(0.92, Math.max(0.52, safe));
    fakeP = 1 - realP;
  } else {
    fakeP = 0.48;
    realP = 0.48;
  }
  const scored = applyProbabilityThresholds(fakeP, realP);
  const reasoning = [
    typeof prediction.explanation === 'string' && prediction.explanation.trim()
      ? prediction.explanation.trim().slice(0, 800)
      : 'Legacy vision path: mapped binary model output to probability scores.',
  ];
  const summary =
    typeof prediction.explanation === 'string' && prediction.explanation.trim()
      ? prediction.explanation.trim().slice(0, 500)
      : `Legacy screening mapped to ${scored.label} (approximate probabilities).`;
  const bundle = ensureInsightBundle(scored.label, {
    summary,
    reasoning,
    detectedArtifacts:
      scored.label === 'ai_generated' ? ['Legacy model flagged synthetic or manipulated cues.'] : [],
  });
  return {
    ...scored,
    reasoning: bundle.reasoning,
    summary: bundle.summary,
    detectedArtifacts: bundle.detectedArtifacts,
    recommendation: bundle.recommendation,
    displayLabel: bundle.displayLabel,
    provider: String(provider || 'legacy'),
    model: '',
  };
}

/**
 * @param {{ apiKey: string; imageDataUrl: string; timeoutMs?: number }} opts
 */
export async function runStructuredOpenAiImageVision(opts) {
  return analyzeMediaWithVisionAI({
    apiKey: opts.apiKey,
    imageDataUrl: opts.imageDataUrl,
    timeoutMs: opts.timeoutMs,
    mediaType: 'image',
    providerId: 'openai',
  });
}

export function structuredVideoFrameUserPrompt(meta) {
  return forensicUserPromptForFrame(meta);
}

export function mapStructuredToVideoScreeningLabel(sl) {
  if (sl === 'ai_generated') return 'likely_ai_generated';
  if (sl === 'real') return 'authentic';
  return 'inconclusive';
}

export function parseStructuredVideoFrameJson(text, expectedFrameIndex, expectedTimestampMs) {
  const obj = tryExtractStructuredJsonObject(text);
  if (!obj) return null;
  const core = finalizeVisionCoreFromModelObject(obj);
  if (!core) return null;
  let fi = Number(obj.frameIndex);
  let ts = Number(obj.timestampMs ?? obj.timestamp_ms);
  if (!Number.isFinite(fi)) fi = expectedFrameIndex;
  if (!Number.isFinite(ts)) ts = expectedTimestampMs;
  const reasoningOut = core.reasoning;
  const artifactsOut = core.detectedArtifacts;
  const summaryOut = core.summary;
  return {
    frameIndex: Math.round(fi),
    timestampMs: Math.round(ts),
    structuredLabel: core.label,
    fakeProbability: core.fakeProbability,
    realProbability: core.realProbability,
    confidence: core.confidence,
    reasoning: reasoningOut,
    detectedArtifacts: artifactsOut,
    summary: String(summaryOut).trim().slice(0, 2000),
    recommendation: core.recommendation,
    displayLabel: core.displayLabel,
    label: mapStructuredToVideoScreeningLabel(core.label),
    reasons: reasoningOut,
    visualSignals: artifactsOut,
    riskFactors: artifactsOut.length ? artifactsOut : reasoningOut.slice(0, 6),
    authenticitySignals:
      reasoningOut.length > artifactsOut.length ? reasoningOut.slice(0, 6) : [],
    observations: [...reasoningOut, ...artifactsOut].slice(0, 12),
    parameterMatches: [],
    aiIndicators: artifactsOut,
    paramSlice: null,
  };
}

/**
 * Aggregate per-frame structured scores into a video-level result.
 */
export function aggregateStructuredVideoFrames(frameRows, opts) {
  const n = frameRows.length;
  const processingTimeMs = typeof opts?.processingTimeMs === 'number' ? opts.processingTimeMs : 0;
  const limitations = [
    'Results are probabilistic and may be wrong; they are not legal or forensic proof.',
    'Only sampled still frames were inspected; temporal-only deepfake cues may be missed.',
  ];
  if (n < 3) limitations.push('Few frames were analyzed; prefer uncertain interpretation.');

  let sumFake = 0;
  let sumReal = 0;
  let sumConf = 0;
  let fakeC = 0;
  let realC = 0;
  let uncC = 0;
  for (const f of frameRows) {
    const fp = typeof f.fakeProbability === 'number' ? f.fakeProbability : 0.5;
    const rp = typeof f.realProbability === 'number' ? f.realProbability : 0.5;
    sumFake += fp;
    sumReal += rp;
    let cc = typeof f.confidence === 'number' ? f.confidence : 0.5;
    if (cc > 1.0001) cc = Math.max(0, Math.min(1, cc / 100));
    cc = Math.max(0, Math.min(1, cc));
    sumConf += cc;
    const sl =
      f.structuredLabel ||
      (f.label === 'likely_ai_generated' ? 'ai_generated' : f.label === 'authentic' ? 'real' : 'uncertain');
    if (sl === 'ai_generated') fakeC += 1;
    else if (sl === 'real') realC += 1;
    else uncC += 1;
  }
  const avgFake = n ? sumFake / n : 0.5;
  const avgReal = n ? sumReal / n : 0.5;
  const avgConf = n ? sumConf / n : 0.5;

  const fakeMajority = fakeC > realC && fakeC > uncC;
  const realMajority = realC > fakeC && realC > uncC;
  let finalStructured = 'uncertain';
  if (avgFake >= FAKE_LABEL_MIN_PROB && fakeMajority) {
    finalStructured = 'ai_generated';
  } else if (avgReal >= REAL_LABEL_MIN_PROB && realMajority) {
    finalStructured = 'real';
  }

  const verdict = structuredLabelToLegacyVerdict(finalStructured);
  const confidence01 = avgConf;

  const frameLine = `Across ${n} sampled frame(s), votes were AI-like ${fakeC}, authentic-like ${realC}, uncertain ${uncC}; mean fakeProbability=${avgFake.toFixed(2)}, mean realProbability=${avgReal.toFixed(2)}, mean confidence=${avgConf.toFixed(2)}.`;
  const summaryParts = [
    `Analyzed ${n} frame(s). ${frameLine}`,
    finalStructured === 'ai_generated'
      ? 'Aggregate pattern suggests synthetic or manipulated-still cues — not proof.'
      : finalStructured === 'real'
        ? 'Aggregate pattern suggests conventional capture across samples — does not rule out editing elsewhere.'
        : 'Aggregate pattern did not clear confidence thresholds; treat as uncertain and review manually.',
  ];
  const summary = summaryParts.join(' ');

  const sortedFrames = [...frameRows].sort((a, b) => a.timestampMs - b.timestampMs);
  const timeline = sortedFrames.map((f) => {
    let c = typeof f.confidence === 'number' ? f.confidence : 0.5;
    if (c > 1.0001) c = Math.max(0, Math.min(1, c / 100));
    return {
      timestampMs: f.timestampMs,
      label: f.label,
      confidence: Math.max(0, Math.min(1, c)),
    };
  });

  const frameResults = sortedFrames.map((f) => ({
    frameIndex: f.frameIndex,
    timestampMs: f.timestampMs,
    label: f.structuredLabel === 'ai_generated' ? 'ai_generated' : f.structuredLabel === 'real' ? 'real' : 'uncertain',
    fakeProbability: f.fakeProbability,
    realProbability: f.realProbability,
    confidence: f.confidence,
    reasoning: Array.isArray(f.reasoning) ? f.reasoning.slice(0, 12) : [],
    detectedArtifacts: Array.isArray(f.detectedArtifacts) ? f.detectedArtifacts.slice(0, 12) : [],
    verdict: f.label,
    observations: Array.isArray(f.observations) ? f.observations.slice(0, 12) : [],
    riskFactors: f.riskFactors?.length ? f.riskFactors.slice(0, 12) : (f.reasons ?? []).slice(0, 12),
    authenticitySignals:
      f.authenticitySignals?.length ? f.authenticitySignals.slice(0, 12) : (f.visualSignals ?? []).slice(0, 12),
  }));

  const reasoningMerged = [];
  const artifactsMerged = [];
  const seenR = new Set();
  const seenA = new Set();
  for (const f of sortedFrames) {
    const rlines = f.reasoning || f.reasons || [];
    for (const line of rlines) {
      const t = String(line).trim();
      if (t && !seenR.has(t)) {
        seenR.add(t);
        reasoningMerged.push(t);
        if (reasoningMerged.length >= 16) break;
      }
    }
    if (reasoningMerged.length >= 16) break;
  }
  for (const f of sortedFrames) {
    const alines = f.detectedArtifacts || f.aiIndicators || [];
    for (const line of alines) {
      const t = String(line).trim();
      if (t && !seenA.has(t)) {
        seenA.add(t);
        artifactsMerged.push(t);
        if (artifactsMerged.length >= 16) break;
      }
    }
    if (artifactsMerged.length >= 16) break;
  }
  const reasoningTop = reasoningMerged.length
    ? [frameLine, ...reasoningMerged].slice(0, 20)
    : [frameLine, ...buildFallbackReasoning(finalStructured)].slice(0, 20);

  const visionModelName = opts?.visionModelName ? opts.visionModelName : 'unknown';

  const videoBundle = ensureInsightBundle(finalStructured, {
    summary,
    reasoning: reasoningTop,
    detectedArtifacts: artifactsMerged,
  });

  return {
    success: true,
    type: 'video',
    label: finalStructured,
    displayLabel: videoBundle.displayLabel,
    confidence: confidence01,
    fakeProbability: avgFake,
    realProbability: avgReal,
    framesAnalyzed: n,
    frameResults,
    fakeFrameCount: fakeC,
    realFrameCount: realC,
    uncertainFrameCount: uncC,
    summary: videoBundle.summary,
    reasoning: videoBundle.reasoning,
    detectedArtifacts: videoBundle.detectedArtifacts,
    recommendation: videoBundle.recommendation,
    processingTimeMs,
    verdict,
    riskFactors: frameRows
      .filter((f) => f.structuredLabel === 'ai_generated' || f.label === 'likely_ai_generated')
      .flatMap((f) => f.reasoning || f.reasons || [])
      .filter(Boolean)
      .slice(0, 16),
    authenticitySignals: frameRows
      .filter((f) => f.structuredLabel === 'real' || f.label === 'authentic')
      .flatMap((f) => f.reasoning || [])
      .filter(Boolean)
      .slice(0, 12),
    limitations,
    timeline,
    model: visionModelName,
    parameterAnalysis: opts?.parameterAnalysis ?? null,
  };
}
