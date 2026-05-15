/**
 * Validates POST /api/verify-video-authenticity JSON for UI use.
 */

import type {
  AuthenticVideoVerificationResponse,
  AuthenticityTimelineMarker,
  AuthenticityVerdict,
  HybridForensicScoresUi,
} from './authenticityVerificationTypes';
import type { PredictVideoApiResponse, VideoScreeningVerdict } from './predictVideoApiTypes';
import { parsePredictVideoApiResponse } from '../../services/predictVideoApiParse';
import {
  emptyAuthenticityAnalysisBundle,
  emptyEnvironmentalPhysics,
  emptyFacialAnalysis,
  emptyLightingShadows,
  emptyMetadataIndicators,
  emptyMotionConsistency,
  emptyObjectStability,
  emptyOpticalCharacteristics,
  emptyTemporalArtifacts,
  emptyTextureDetail,
} from './authenticityVerificationTypes';

function isAuthenticityVerdict(s: string): s is AuthenticityVerdict {
  return (
    s === 'authentic' ||
    s === 'mostly_authentic' ||
    s === 'suspicious' ||
    s === 'likely_ai_generated' ||
    s === 'inconclusive'
  );
}

function boolish(v: unknown, fallback = false): boolean {
  if (v === true) return true;
  if (v === false) return false;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true' || s === 'yes') return true;
    if (s === 'false' || s === 'no') return false;
  }
  return fallback;
}

function score01(v: unknown, fallback = 0.5): number {
  let x = Number(v);
  if (!Number.isFinite(x)) return fallback;
  if (x > 1.0001) x = Math.max(0, Math.min(1, x / 100));
  return Math.max(0, Math.min(1, x));
}

function strList(v: unknown, cap: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, cap);
}

function parseMotion(o: unknown) {
  const d = emptyMotionConsistency();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.cameraShakeNatural = boolish(r.cameraShakeNatural);
  d.movementRealism = score01(r.movementRealism);
  d.temporalConsistency = score01(r.temporalConsistency);
  d.motionBlurNatural = boolish(r.motionBlurNatural);
  d.morphingDetected = boolish(r.morphingDetected);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseFacial(o: unknown) {
  const d = emptyFacialAnalysis();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.facialGeometryStable = boolish(r.facialGeometryStable);
  d.blinkingNatural = boolish(r.blinkingNatural);
  d.eyeDirectionConsistent = boolish(r.eyeDirectionConsistent);
  d.lipSyncNatural = boolish(r.lipSyncNatural);
  d.facialWarpingDetected = boolish(r.facialWarpingDetected);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseObjectStability(o: unknown) {
  const d = emptyObjectStability();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.geometryStable = boolish(r.geometryStable);
  d.backgroundStable = boolish(r.backgroundStable);
  d.handConsistency = score01(r.handConsistency);
  d.clothingPhysicsNatural = boolish(r.clothingPhysicsNatural);
  d.objectPersistenceStable = boolish(r.objectPersistenceStable);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseLighting(o: unknown) {
  const d = emptyLightingShadows();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.lightingConsistent = boolish(r.lightingConsistent);
  d.shadowsPhysicallyCorrect = boolish(r.shadowsPhysicallyCorrect);
  d.reflectionsStable = boolish(r.reflectionsStable);
  d.exposureTransitionsNatural = boolish(r.exposureTransitionsNatural);
  d.illuminationFlickerDetected = boolish(r.illuminationFlickerDetected);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseOptical(o: unknown) {
  const d = emptyOpticalCharacteristics();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.depthOfFieldNatural = boolish(r.depthOfFieldNatural);
  d.autofocusNatural = boolish(r.autofocusNatural);
  d.sensorNoisePresent = boolish(r.sensorNoisePresent);
  d.compressionLooksAuthentic = boolish(r.compressionLooksAuthentic);
  d.rollingShutterPresent = boolish(r.rollingShutterPresent);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseTexture(o: unknown) {
  const d = emptyTextureDetail();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.skinTextureStable = boolish(r.skinTextureStable);
  d.hairDetailStable = boolish(r.hairDetailStable);
  d.detailPreserved = boolish(r.detailPreserved);
  d.oversmoothingDetected = boolish(r.oversmoothingDetected);
  d.edgeSharpnessNatural = boolish(r.edgeSharpnessNatural);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseTemporal(o: unknown) {
  const d = emptyTemporalArtifacts();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.objectMorphingDetected = boolish(r.objectMorphingDetected);
  d.identityDriftDetected = boolish(r.identityDriftDetected);
  d.geometryInconsistencyDetected = boolish(r.geometryInconsistencyDetected);
  d.hallucinationDetected = boolish(r.hallucinationDetected);
  d.temporalGhostingDetected = boolish(r.temporalGhostingDetected);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseEnv(o: unknown) {
  const d = emptyEnvironmentalPhysics();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.walkingPhysicsNatural = boolish(r.walkingPhysicsNatural);
  d.inertiaRealistic = boolish(r.inertiaRealistic);
  d.crowdBehaviorNatural = boolish(r.crowdBehaviorNatural);
  d.movementTimingPlausible = boolish(r.movementTimingPlausible);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseMeta(o: unknown) {
  const d = emptyMetadataIndicators();
  if (!o || typeof o !== 'object') return d;
  const r = o as Record<string, unknown>;
  d.metadataAvailable = boolish(r.metadataAvailable);
  d.suspiciousMetadata = boolish(r.suspiciousMetadata);
  d.editingSoftwareDetected = boolish(r.editingSoftwareDetected);
  d.encoderLooksAuthentic = boolish(r.encoderLooksAuthentic);
  d.observations = strList(r.observations, 12);
  return d;
}

function parseAuthenticityBundle(raw: unknown) {
  const base = emptyAuthenticityAnalysisBundle();
  if (!raw || typeof raw !== 'object') return base;
  const a = raw as Record<string, unknown>;
  return {
    motionConsistency: parseMotion(a.motionConsistency),
    facialAnalysis: parseFacial(a.facialAnalysis),
    objectStability: parseObjectStability(a.objectStability),
    lightingAndShadows: parseLighting(a.lightingAndShadows),
    opticalCharacteristics: parseOptical(a.opticalCharacteristics),
    textureAndDetail: parseTexture(a.textureAndDetail),
    temporalArtifacts: parseTemporal(a.temporalArtifacts),
    environmentalPhysics: parseEnv(a.environmentalPhysics),
    metadataIndicators: parseMeta(a.metadataIndicators),
  };
}

function parseForensicScores(raw: unknown): HybridForensicScoresUi | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const n = (k: string, fb: number) => {
    const x = Number(o[k]);
    return Number.isFinite(x) ? Math.max(0, Math.min(1, x > 1.0001 ? x / 100 : x)) : fb;
  };
  return {
    temporalConsistency: n('temporalConsistency', 0.5),
    facialStability: n('facialStability', 0.5),
    motionRealism: n('motionRealism', 0.5),
    opticalForensics: n('opticalForensics', 0.5),
    objectStability: n('objectStability', 0.5),
    environmentalRealism: n('environmentalRealism', 0.5),
    gptReasoningConfidence:
      o.gptReasoningConfidence === undefined ? undefined : n('gptReasoningConfidence', 0.55),
    weightedSupport01: n('weightedSupport01', 0.5),
  };
}

function screeningVerdictToAuthenticity(verdict: VideoScreeningVerdict): AuthenticityVerdict {
  return verdict as AuthenticityVerdict;
}

function authenticitySupportFromFrame(label: VideoScreeningVerdict, confidence: number): number {
  const c = Math.max(0, Math.min(1, confidence));
  if (label === 'authentic') return 0.35 + 0.65 * c;
  if (label === 'likely_ai_generated') return Math.max(0.06, 0.22 + 0.35 * (1 - c));
  if (label === 'suspicious') return Math.max(0.22, 0.55 - 0.35 * c);
  return 0.5;
}

/** Maps POST /api/predict-video success JSON into the legacy authenticity UI envelope. */
export function mapPredictVideoResponseToAuthenticVerification(
  pv: PredictVideoApiResponse,
): AuthenticVideoVerificationResponse {
  const verdict = screeningVerdictToAuthenticity(pv.verdict);
  const frameResults: AuthenticVideoVerificationResponse['frameResults'] = pv.frameResults.map((fr) => {
    const obs = [...fr.observations, ...fr.reasons].filter((s) => typeof s === 'string' && s.trim()).slice(0, 14);
    return {
      frameIndex: fr.frameIndex,
      timestampMs: fr.timestampMs,
      authenticitySupportScore: authenticitySupportFromFrame(fr.label, fr.confidence),
      observations: obs.map((s) => s.trim()),
    };
  });

  const timeline: AuthenticVideoVerificationResponse['timeline'] = pv.timeline.map((t) => {
    const sev: AuthenticityTimelineMarker['severity'] =
      t.severity === 'high' ? 'high' : t.severity === 'medium' ? 'medium' : 'info';
    const note =
      typeof t.note === 'string' && t.note.trim()
        ? t.note.trim().slice(0, 500)
        : `Sample at ${(t.timestampMs / 1000).toFixed(1)}s: ${t.label}`;
    let frameIndex = typeof t.frameIndex === 'number' && t.frameIndex >= 0 ? t.frameIndex : -1;
    if (frameIndex < 0) {
      const hit = pv.frameResults.find((fr) => fr.timestampMs === t.timestampMs);
      frameIndex = hit ? hit.frameIndex : 0;
    }
    return {
      frameIndex,
      timestampMs: t.timestampMs,
      note,
      severity: sev,
    };
  });

  return {
    verdict,
    confidence: pv.confidence,
    summary: pv.summary,
    authenticityAnalysis: emptyAuthenticityAnalysisBundle(),
    positiveAuthenticitySignals: [...pv.authenticitySignals],
    riskFactors: [...pv.riskFactors],
    suspiciousSignals: pv.riskFactors.length ? [...pv.riskFactors] : undefined,
    limitations: [...pv.limitations],
    frameResults,
    timeline,
  };
}

/**
 * Parses POST /api/verify-video-authenticity responses: predict-video-aligned screening JSON first,
 * then the legacy authenticity-only envelope.
 */
export function parseVerifyVideoAuthenticityResponse(data: unknown): AuthenticVideoVerificationResponse | null {
  const pv = parsePredictVideoApiResponse(data);
  if (pv) return mapPredictVideoResponseToAuthenticVerification(pv);
  return parseAuthenticVideoVerificationResponse(data);
}

export function parseAuthenticVideoVerificationResponse(data: unknown): AuthenticVideoVerificationResponse | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const verdictRaw = typeof d.verdict === 'string' ? d.verdict.trim().toLowerCase().replace(/-/g, '_') : '';
  if (!isAuthenticityVerdict(verdictRaw)) return null;
  const conf = score01(d.confidence, 0.5);
  const summary = typeof d.summary === 'string' ? d.summary.trim().slice(0, 8000) : '';
  const authenticityAnalysis = parseAuthenticityBundle(d.authenticityAnalysis);

  const positiveAuthenticitySignals = strList(d.positiveAuthenticitySignals, 20);
  const riskFactors = strList(d.riskFactors, 20);
  const suspiciousSignals = strList(d.suspiciousSignals, 20);
  const limitations = strList(d.limitations, 24);
  const forensicScores = parseForensicScores(d.forensicScores);
  const hybridGptNotes = strList(d.hybridGptNotes, 8);

  const frameResults: AuthenticVideoVerificationResponse['frameResults'] = [];
  if (Array.isArray(d.frameResults)) {
    for (const fr of d.frameResults) {
      if (!fr || typeof fr !== 'object') continue;
      const o = fr as Record<string, unknown>;
      const fi = Number(o.frameIndex);
      const ts = Number(o.timestampMs);
      if (!Number.isInteger(fi) || fi < 0 || !Number.isFinite(ts) || ts < 0) continue;
      frameResults.push({
        frameIndex: fi,
        timestampMs: Math.round(ts),
        authenticitySupportScore: score01(o.authenticitySupportScore),
        observations: strList(o.observations, 14),
      });
    }
  }

  const timeline: AuthenticVideoVerificationResponse['timeline'] = [];
  if (Array.isArray(d.timeline)) {
    for (const t of d.timeline) {
      if (!t || typeof t !== 'object') continue;
      const o = t as Record<string, unknown>;
      const fi = Number(o.frameIndex);
      const ts = Number(o.timestampMs);
      const note = typeof o.note === 'string' ? o.note.trim().slice(0, 500) : '';
      const sevRaw = typeof o.severity === 'string' ? o.severity.trim().toLowerCase() : '';
      const severity: AuthenticityTimelineMarker['severity'] =
        sevRaw === 'high' || sevRaw === 'medium' || sevRaw === 'info' ? sevRaw : 'medium';
      if (!Number.isInteger(fi) || fi < 0 || !Number.isFinite(ts) || ts < 0) continue;
      timeline.push({ frameIndex: fi, timestampMs: Math.round(ts), note, severity });
    }
  }

  return {
    verdict: verdictRaw as AuthenticityVerdict,
    confidence: conf,
    summary,
    authenticityAnalysis,
    positiveAuthenticitySignals,
    riskFactors,
    suspiciousSignals: suspiciousSignals.length ? suspiciousSignals : riskFactors,
    limitations,
    frameResults,
    timeline,
    forensicScores,
    hybridGptNotes: hybridGptNotes.length ? hybridGptNotes : undefined,
  };
}
