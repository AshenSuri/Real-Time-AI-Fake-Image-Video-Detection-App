/**
 * Shared parsing for POST /api/predict-video responses (used by backendApiService and aiDetectionApi).
 */

import type {
  PredictVideoApiResponse,
  PredictVideoFrameResult,
  VideoScreeningVerdict,
} from '../features/video-detection/predictVideoApiTypes';
import type { AiVideoParameterAnalysis } from '../features/video-detection/aiVideoParameterAnalysisTypes';
import { emptyAiVideoParameterAnalysis } from '../features/video-detection/aiVideoParameterAnalysisTypes';

function isVideoScreeningVerdict(s: string): s is VideoScreeningVerdict {
  return (
    s === 'authentic' ||
    s === 'suspicious' ||
    s === 'likely_ai_generated' ||
    s === 'inconclusive'
  );
}

function strArrParse(a: unknown, cap: number): string[] {
  if (!Array.isArray(a)) return [];
  return a
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, cap);
}

function parseParameterAnalysis(raw: unknown): AiVideoParameterAnalysis {
  const d = emptyAiVideoParameterAnalysis();
  if (!raw || typeof raw !== 'object') return d;
  const p = raw as Record<string, unknown>;
  const scene = p.scene && typeof p.scene === 'object' ? (p.scene as Record<string, unknown>) : null;
  const subject = p.subject && typeof p.subject === 'object' ? (p.subject as Record<string, unknown>) : null;
  const camera = p.camera && typeof p.camera === 'object' ? (p.camera as Record<string, unknown>) : null;
  const lighting = p.lighting && typeof p.lighting === 'object' ? (p.lighting as Record<string, unknown>) : null;
  const quality = p.quality && typeof p.quality === 'object' ? (p.quality as Record<string, unknown>) : null;

  if (scene) {
    d.scene.location = typeof scene.location === 'string' ? scene.location.trim().slice(0, 800) : '';
    d.scene.timeOfDay = typeof scene.timeOfDay === 'string' ? scene.timeOfDay.trim().slice(0, 200) : '';
    d.scene.environment = strArrParse(scene.environment, 24);
    d.scene.visibleActivity =
      typeof scene.visibleActivity === 'string' ? scene.visibleActivity.trim().slice(0, 800) : '';
    d.scene.aiIndicators = strArrParse(scene.aiIndicators, 28);
  }
  if (subject) {
    d.subject.characters = typeof subject.characters === 'string' ? subject.characters.trim().slice(0, 800) : '';
    d.subject.clothing = typeof subject.clothing === 'string' ? subject.clothing.trim().slice(0, 400) : '';
    d.subject.behavior = typeof subject.behavior === 'string' ? subject.behavior.trim().slice(0, 800) : '';
    d.subject.naturalnessIssues = strArrParse(subject.naturalnessIssues, 24);
  }
  if (camera) {
    d.camera.movement = typeof camera.movement === 'string' ? camera.movement.trim().slice(0, 400) : '';
    d.camera.framing = typeof camera.framing === 'string' ? camera.framing.trim().slice(0, 400) : '';
    d.camera.depthOfField = typeof camera.depthOfField === 'string' ? camera.depthOfField.trim().slice(0, 400) : '';
    d.camera.motionQuality = typeof camera.motionQuality === 'string' ? camera.motionQuality.trim().slice(0, 400) : '';
    d.camera.aiIndicators = strArrParse(camera.aiIndicators, 24);
  }
  if (lighting) {
    d.lighting.lightingType =
      typeof lighting.lightingType === 'string' ? lighting.lightingType.trim().slice(0, 400) : '';
    d.lighting.mood = typeof lighting.mood === 'string' ? lighting.mood.trim().slice(0, 400) : '';
    d.lighting.colorStyle = typeof lighting.colorStyle === 'string' ? lighting.colorStyle.trim().slice(0, 400) : '';
    d.lighting.inconsistencies = strArrParse(lighting.inconsistencies, 24);
  }
  if (quality) {
    d.quality.visualStyle = typeof quality.visualStyle === 'string' ? quality.visualStyle.trim().slice(0, 400) : '';
    d.quality.detailLevel = typeof quality.detailLevel === 'string' ? quality.detailLevel.trim().slice(0, 400) : '';
    d.quality.renderingQuality =
      typeof quality.renderingQuality === 'string' ? quality.renderingQuality.trim().slice(0, 400) : '';
    d.quality.duration = typeof quality.duration === 'string' ? quality.duration.trim().slice(0, 120) : '';
    d.quality.aspectRatio = typeof quality.aspectRatio === 'string' ? quality.aspectRatio.trim().slice(0, 64) : '';
    d.quality.fps =
      typeof quality.fps === 'number' && Number.isFinite(quality.fps)
        ? String(quality.fps).slice(0, 40)
        : typeof quality.fps === 'string'
          ? quality.fps.trim().slice(0, 40)
          : '';
    d.quality.aiIndicators = strArrParse(quality.aiIndicators, 28);
  }
  return d;
}

export function parsePredictVideoFrameResult(raw: unknown): PredictVideoFrameResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const verdictRaw = typeof o.verdict === 'string' ? o.verdict.trim().toLowerCase() : '';
  const labelRaw =
    verdictRaw || (typeof o.label === 'string' ? o.label.trim().toLowerCase() : '');
  const labelNorm = labelRaw.replace(/-/g, '_');
  const label =
    labelNorm === 'ai_generated' || labelNorm === 'fake' || labelNorm === 'synthetic'
      ? 'likely_ai_generated'
      : labelNorm === 'likely_ai_generated' || (labelNorm.includes('likely') && labelNorm.includes('ai'))
        ? 'likely_ai_generated'
        : labelNorm.includes('suspicious')
          ? 'suspicious'
          : labelNorm === 'authentic' || labelNorm === 'real'
            ? 'authentic'
            : labelNorm === 'inconclusive' || labelNorm === 'uncertain'
              ? 'inconclusive'
              : isVideoScreeningVerdict(labelNorm)
                ? labelNorm
                : null;
  if (!label) return null;
  let conf = Number(o.confidence);
  if (!Number.isFinite(conf)) conf = 0.45;
  if (conf > 1.0001) conf = Math.max(0, Math.min(1, conf / 100));
  conf = Math.max(0, Math.min(1, conf));
  const fi = Number(o.frameIndex);
  const ts = Number(o.timestampMs);
  if (!Number.isInteger(fi) || fi < 0 || !Number.isFinite(ts) || ts < 0) return null;
  const observations = Array.isArray(o.observations)
    ? o.observations.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, 12)
    : [];
  const reasonsRaw = Array.isArray(o.reasons)
    ? o.reasons.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const reasons = reasonsRaw.length ? reasonsRaw : observations.slice(0, 6);
  const visualRaw = Array.isArray(o.visualSignals)
    ? o.visualSignals.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const visualSignals = visualRaw.length ? visualRaw : observations.slice(0, 6);
  const riskFactorsExplicit = Array.isArray(o.riskFactors)
    ? o.riskFactors.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const authenticityExplicit = Array.isArray(o.authenticitySignals)
    ? o.authenticitySignals.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const riskFactors = riskFactorsExplicit.length ? riskFactorsExplicit : reasons;
  const authenticitySignals = authenticityExplicit.length ? authenticityExplicit : visualSignals;
  const fp = Number(o.fakeProbability);
  const rp = Number(o.realProbability);
  let reasoningArr = Array.isArray(o.reasoning)
    ? o.reasoning.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, 14)
    : [];
  if (!reasoningArr.length && typeof o.reasoning === 'string' && o.reasoning.trim()) {
    reasoningArr = o.reasoning
      .split(/\n+|[•*]\s*/)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 14);
  }
  let detectedArr = Array.isArray(o.detectedArtifacts)
    ? o.detectedArtifacts
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 14)
    : [];
  if (!detectedArr.length && typeof o.detectedArtifacts === 'string' && o.detectedArtifacts.trim()) {
    detectedArr = o.detectedArtifacts
      .split(/[,;]\s*|\n+/)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 14);
  }
  return {
    frameIndex: fi,
    timestampMs: Math.round(ts),
    label,
    confidence: conf,
    fakeProbability: Number.isFinite(fp) ? Math.max(0, Math.min(1, fp)) : undefined,
    realProbability: Number.isFinite(rp) ? Math.max(0, Math.min(1, rp)) : undefined,
    reasoning: reasoningArr.length ? reasoningArr : undefined,
    detectedArtifacts: detectedArr.length ? detectedArr : undefined,
    reasons,
    visualSignals,
    riskFactors,
    authenticitySignals,
    observations,
    parameterMatches: Array.isArray(o.parameterMatches)
      ? o.parameterMatches.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, 12)
      : [],
    aiIndicators: Array.isArray(o.aiIndicators)
      ? o.aiIndicators.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, 12)
      : [],
  };
}

/**
 * Validates POST /api/predict-video JSON. Returns null if the payload cannot be trusted for UI.
 */
export function parsePredictVideoApiResponse(data: unknown): PredictVideoApiResponse | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.success === false) return null;
  let verdictRaw = typeof d.verdict === 'string' ? d.verdict.trim().toLowerCase() : '';
  if (!isVideoScreeningVerdict(verdictRaw)) {
    const lr = typeof d.label === 'string' ? d.label.trim().toLowerCase() : '';
    if (lr === 'ai_generated') verdictRaw = 'likely_ai_generated';
    else if (lr === 'real') verdictRaw = 'authentic';
    else if (lr === 'uncertain') verdictRaw = 'inconclusive';
  }
  if (!isVideoScreeningVerdict(verdictRaw)) return null;
  const verdict = verdictRaw as VideoScreeningVerdict;
  let conf = Number(d.confidence);
  if (!Number.isFinite(conf)) conf = 0.45;
  if (conf > 1.0001) conf = Math.max(0, Math.min(1, conf / 100));
  conf = Math.max(0, Math.min(1, conf));
  let summary = typeof d.summary === 'string' ? d.summary.trim() : '';
  if (!summary) {
    summary = `Probabilistic screening result (${verdict}). The server omitted a detailed summary — treat labels cautiously.`;
  }
  const riskFactors = Array.isArray(d.riskFactors)
    ? d.riskFactors.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const authenticitySignals = Array.isArray(d.authenticitySignals)
    ? d.authenticitySignals.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const limitations = Array.isArray(d.limitations)
    ? d.limitations.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  if (!Array.isArray(d.frameResults) || d.frameResults.length === 0) return null;
  const frameResults: PredictVideoFrameResult[] = [];
  for (const fr of d.frameResults) {
    const parsed = parsePredictVideoFrameResult(fr);
    if (!parsed) return null;
    frameResults.push(parsed);
  }
  const timeline: PredictVideoApiResponse['timeline'] = [];
  if (Array.isArray(d.timeline)) {
    for (const t of d.timeline) {
      if (!t || typeof t !== 'object') continue;
      const o = t as Record<string, unknown>;
      const ts = Number(o.timestampMs);
      if (!Number.isFinite(ts)) continue;
      let fi = Number(o.frameIndex);
      const labRaw = typeof o.label === 'string' ? o.label.trim().toLowerCase() : '';
      const labNorm = labRaw.replace(/-/g, '_');
      const lab =
        labNorm === 'ai_generated' || labNorm === 'fake'
          ? 'likely_ai_generated'
          : labNorm === 'likely_ai_generated' || (labNorm.includes('likely') && labNorm.includes('ai'))
            ? 'likely_ai_generated'
            : labNorm.includes('suspicious')
              ? 'suspicious'
              : labNorm === 'authentic' || labNorm === 'real'
                ? 'authentic'
                : labNorm === 'inconclusive' || labNorm === 'uncertain'
                  ? 'inconclusive'
                  : isVideoScreeningVerdict(labRaw)
                    ? (labRaw as VideoScreeningVerdict)
                    : null;
      if (!lab) continue;
      let tconf = Number(o.confidence);
      if (!Number.isFinite(tconf)) tconf = 0.55;
      if (tconf > 1.0001) tconf = Math.max(0, Math.min(1, tconf / 100));
      tconf = Math.max(0, Math.min(1, tconf));
      const sev =
        o.severity === 'high' || o.severity === 'medium'
          ? o.severity
          : lab === 'likely_ai_generated'
            ? 'high'
            : 'medium';
      const note =
        typeof o.note === 'string' && o.note.trim()
          ? o.note.trim()
          : lab === 'likely_ai_generated'
            ? 'Elevated synthetic risk at this sample'
            : lab === 'suspicious'
              ? 'Ambiguous cues at this sample'
              : lab === 'authentic'
                ? 'Resembles conventional capture at this sample'
                : 'Insufficient evidence at this sample';
      if (!Number.isInteger(fi) || fi < 0) fi = -1;
      const marker: PredictVideoApiResponse['timeline'][number] = {
        timestampMs: Math.round(ts),
        label: lab,
        confidence: tconf,
        severity: sev,
        note,
      };
      if (fi >= 0) marker.frameIndex = fi;
      timeline.push(marker);
    }
  }
  for (let i = 0; i < timeline.length; i++) {
    const row = timeline[i]!;
    if (row.frameIndex === undefined || row.frameIndex < 0) {
      const hit = frameResults.find((fr) => fr.timestampMs === row.timestampMs);
      row.frameIndex = hit ? hit.frameIndex : i;
    }
  }
  const parameterAnalysis = parseParameterAnalysis(d.parameterAnalysis);
  let videoReasoning = Array.isArray(d.reasoning)
    ? d.reasoning.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, 20)
    : [];
  if (!videoReasoning.length && typeof d.reasoning === 'string' && d.reasoning.trim()) {
    videoReasoning = d.reasoning
      .split(/\n+|[•*]\s*/)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  let videoArtifacts = Array.isArray(d.detectedArtifacts)
    ? d.detectedArtifacts
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 20)
    : [];
  if (!videoArtifacts.length && typeof d.detectedArtifacts === 'string' && d.detectedArtifacts.trim()) {
    videoArtifacts = d.detectedArtifacts
      .split(/[,;]\s*|\n+/)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  const plRaw = typeof d.label === 'string' ? d.label.trim().toLowerCase() : '';
  const pipelineLabel =
    plRaw === 'real' || plRaw === 'authentic'
      ? ('real' as const)
      : plRaw === 'ai_generated' || plRaw === 'fake'
        ? ('ai_generated' as const)
        : plRaw === 'uncertain'
          ? ('uncertain' as const)
          : undefined;
  const recommendation =
    typeof d.recommendation === 'string' && d.recommendation.trim() ? d.recommendation.trim().slice(0, 1600) : undefined;
  const displayLabel =
    typeof d.displayLabel === 'string' && d.displayLabel.trim() ? d.displayLabel.trim().slice(0, 80) : undefined;
  const fakeTop = Number(d.fakeProbability);
  const realTop = Number(d.realProbability);
  const framesAnalyzed = Number(d.framesAnalyzed);
  const processingTimeMs = Number(d.processingTimeMs);
  const fakeFrameCount = Number(d.fakeFrameCount);
  const realFrameCount = Number(d.realFrameCount);
  const uncertainFrameCount = Number(d.uncertainFrameCount);

  return {
    verdict,
    pipelineLabel,
    confidence: conf,
    fakeProbability: Number.isFinite(fakeTop) ? Math.max(0, Math.min(1, fakeTop)) : undefined,
    realProbability: Number.isFinite(realTop) ? Math.max(0, Math.min(1, realTop)) : undefined,
    framesAnalyzed: Number.isFinite(framesAnalyzed) ? Math.round(framesAnalyzed) : undefined,
    processingTimeMs: Number.isFinite(processingTimeMs) ? Math.round(processingTimeMs) : undefined,
    fakeFrameCount: Number.isFinite(fakeFrameCount) ? Math.round(fakeFrameCount) : undefined,
    realFrameCount: Number.isFinite(realFrameCount) ? Math.round(realFrameCount) : undefined,
    uncertainFrameCount: Number.isFinite(uncertainFrameCount) ? Math.round(uncertainFrameCount) : undefined,
    summary,
    reasoning: videoReasoning.length ? videoReasoning : undefined,
    detectedArtifacts: videoArtifacts.length ? videoArtifacts : undefined,
    recommendation,
    displayLabel,
    riskFactors,
    authenticitySignals,
    limitations,
    parameterAnalysis,
    frameResults,
    timeline,
    model: typeof d.model === 'string' ? d.model.trim() : undefined,
  };
}
