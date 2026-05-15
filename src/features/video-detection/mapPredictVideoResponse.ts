/**
 * Maps POST /api/predict-video JSON into the app's VideoDetectionAggregate shape
 * (SQLite + UI). Keeps legacy fields populated while exposing richer verdict metadata.
 */

import type { DetectionResult } from '../../store/detectionStore';
import type { VideoDetectionAggregate, VideoFrameAnalysisResult } from './types';
import type { PredictVideoApiResponse, PredictVideoFrameResult, VideoScreeningVerdict } from './predictVideoApiTypes';
import { MIN_FRAMES_FOR_RELIABLE_VERDICT, timelineCoveragePercent } from '../../utils/videoFramePlan';

/**
 * Extra client-side conservative voting on per-frame labels. Does not claim certainty.
 */
export function refinePredictVideoResponseConservative(api: PredictVideoApiResponse): PredictVideoApiResponse {
  const frames = api.frameResults ?? [];
  const n = Math.max(frames.length, 1);
  let likelyHigh = 0;
  let authHigh = 0;
  let susp = 0;
  let inconc = 0;
  for (const f of frames) {
    const c = typeof f.confidence === 'number' && Number.isFinite(f.confidence) ? f.confidence : 0;
    if (f.label === 'likely_ai_generated' && c > 0.75) likelyHigh += 1;
    if (f.label === 'authentic' && c > 0.7) authHigh += 1;
    if (f.label === 'suspicious') susp += 1;
    if (f.label === 'inconclusive') inconc += 1;
  }

  let verdict: VideoScreeningVerdict = api.verdict;
  let confidence = Math.max(0, Math.min(1, api.confidence));
  const limitations = [...(api.limitations ?? [])];

  if (likelyHigh / n >= 0.5 && likelyHigh >= 2) {
    verdict = 'likely_ai_generated';
    confidence = Math.min(0.88, Math.max(confidence, 0.56 + (likelyHigh / n) * 0.26));
  } else if (authHigh / n >= 0.5 && likelyHigh === 0) {
    verdict = 'authentic';
    confidence = Math.min(0.9, Math.max(confidence, 0.55 + (authHigh / n) * 0.22));
  } else if (inconc / n > 0.45 || (susp >= 2 && likelyHigh === 0)) {
    verdict = verdict === 'likely_ai_generated' ? 'suspicious' : 'inconclusive';
    confidence = Math.min(confidence, 0.7);
  }

  limitations.push('Sparse temporal sampling may miss motion-only artifacts.');
  return { ...api, verdict, confidence, limitations };
}

function verdictToDetectionResult(v: VideoScreeningVerdict): DetectionResult {
  if (v === 'likely_ai_generated') return 'ai_generated';
  if (v === 'authentic') return 'authentic';
  return 'uncertain';
}

function frameLabelToDetectionResult(label: VideoScreeningVerdict): DetectionResult {
  if (label === 'likely_ai_generated') return 'ai_generated';
  if (label === 'authentic') return 'authentic';
  return 'uncertain';
}

function frameAiPercent(f: PredictVideoFrameResult): number {
  if (typeof f.fakeProbability === 'number' && Number.isFinite(f.fakeProbability)) {
    return Math.round(Math.min(98, Math.max(4, f.fakeProbability * 100)));
  }
  const c = typeof f.confidence === 'number' && Number.isFinite(f.confidence) ? f.confidence : 0.5;
  switch (f.label) {
    case 'likely_ai_generated':
      return Math.round(Math.min(98, Math.max(55, 58 + c * 40)));
    case 'suspicious':
      return Math.round(Math.min(88, Math.max(38, 40 + c * 32)));
    case 'authentic':
      return Math.round(Math.max(4, Math.min(42, 36 - c * 28)));
    default:
      return Math.round(Math.min(62, Math.max(38, 48 + (c - 0.5) * 28)));
  }
}

function frameConfidencePercent(f: PredictVideoFrameResult): number {
  const c = typeof f.confidence === 'number' && Number.isFinite(f.confidence) ? f.confidence : 0.5;
  return Math.round(Math.min(98, Math.max(35, c * 100)));
}

export function mapPredictVideoApiToAggregate(
  api: PredictVideoApiResponse,
  durationMs: number,
  sampleTimestampsMs: number[],
): VideoDetectionAggregate {
  const apiRefined = refinePredictVideoResponseConservative(api);
  const frame_results: VideoFrameAnalysisResult[] = apiRefined.frameResults.map((f) => {
    const detectionResult = frameLabelToDetectionResult(f.label);
    const aiProbabilityPercent = frameAiPercent(f);
    const confidence = frameConfidencePercent(f);
    const bits = [
      ...(f.observations?.slice(0, 3) ?? []),
      f.reasons?.[0],
      f.riskFactors?.[0],
      f.authenticitySignals?.[0],
    ]
      .filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
      .map((x) => x.trim());
    const explanation = bits.filter(Boolean).slice(0, 4).join(' · ') || undefined;
    return {
      frameIndex: f.frameIndex,
      timestampMs: f.timestampMs,
      detectionResult,
      confidence,
      aiProbabilityPercent,
      explanation,
      source: 'cloud_api',
      frame_class: f.label.toUpperCase(),
      internal_class: f.label.toUpperCase(),
    };
  });

  const total = frame_results.length;
  const ai_frame_count = frame_results.filter((x) => x.aiProbabilityPercent >= 62).length;
  const suspicious_frame_count = frame_results.filter((x) => x.aiProbabilityPercent >= 42).length;
  const displayAiPct = Math.round(
    frame_results.reduce((s, x) => s + x.aiProbabilityPercent, 0) / Math.max(total, 1),
  );

  const final_result = verdictToDetectionResult(apiRefined.verdict);
  const confidencePct = Math.round(Math.min(98, Math.max(36, apiRefined.confidence * 100)));

  let screeningSummary = apiRefined.summary;
  if (final_result === 'uncertain' || apiRefined.pipelineLabel === 'uncertain') {
    screeningSummary = `Result uncertain — this media requires manual review.\n\n${screeningSummary}`;
  }
  const ts = sampleTimestampsMs.length ? sampleTimestampsMs : frame_results.map((r) => r.timestampMs);
  const coverage = timelineCoveragePercent(ts, durationMs);
  /** Five-frame screening is intentionally sparse; do not treat as "low" solely due to frame count < 6. */
  const lowFrameReliability = total < 3;
  const reliabilityScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        Math.min(40, (total / Math.max(MIN_FRAMES_FOR_RELIABLE_VERDICT, 1)) * 34) +
          Math.min(35, coverage * 0.33) +
          (lowFrameReliability ? 8 : 22),
      ),
    ),
  );

  const aiPercents = frame_results.map((f) => f.aiProbabilityPercent);
  const meanAi = aiPercents.reduce((a, b) => a + b, 0) / Math.max(aiPercents.length, 1);
  const variance =
    aiPercents.reduce((s, v) => s + (v - meanAi) ** 2, 0) / Math.max(aiPercents.length, 1);
  const temporal_consistency_score = Math.max(0, Math.min(1, 1 - Math.sqrt(variance / 100) * 2));

  const uncertaintyNotice =
    'This result is probabilistic and is not guaranteed. It cannot prove a video is wholly authentic or synthetic, and sampled frames may miss cues visible only in motion.';

  const explanation = [
    apiRefined.authenticitySignals?.length
      ? `Authenticity signals:\n- ${apiRefined.authenticitySignals.join('\n- ')}`
      : '',
    '',
    apiRefined.limitations.length ? `Limitations:\n- ${apiRefined.limitations.join('\n- ')}` : '',
    '',
    uncertaintyNotice,
  ]
    .filter(Boolean)
    .join('\n');

  const forensic_summary = [
    `${apiRefined.verdict.replace(/_/g, ' ')} · ${confidencePct}% (aggregate confidence)`,
    `${total} frame(s) · median-ish AI% ≈ ${displayAiPct}`,
  ].join(' · ');

  return {
    duration_ms: Math.max(0, Math.floor(durationMs)),
    final_result,
    videoVerdict: apiRefined.verdict,
    confidence01: apiRefined.confidence,
    riskFactors: [...apiRefined.riskFactors],
    limitations: [...apiRefined.limitations],
    screeningSummary,
    screeningAuthenticitySignals: [...(apiRefined.authenticitySignals ?? [])],
    timelineMarkers: apiRefined.timeline.map((t) => {
      const fi =
        typeof t.frameIndex === 'number' && t.frameIndex >= 0
          ? t.frameIndex
          : frame_results.findIndex((r) => r.timestampMs === t.timestampMs);
      const label = t.label;
      const severity =
        t.severity ?? (label === 'likely_ai_generated' ? 'high' : label === 'suspicious' ? 'medium' : 'medium');
      const note =
        t.note ??
        (label === 'likely_ai_generated'
          ? 'Elevated synthetic risk'
          : label === 'suspicious'
            ? 'Ambiguous cues'
            : label === 'authentic'
              ? 'Conventional capture cues'
              : 'Insufficient evidence');
      return {
        timestampMs: t.timestampMs,
        label,
        severity,
        note,
        frameIndex: fi >= 0 ? fi : 0,
      };
    }),
    uncertaintyNotice,
    usedCloudBatchEndpoint: true,
    ai_frame_count,
    suspicious_frame_count,
    ai_probability_percent: displayAiPct,
    confidence: confidencePct,
    total_frames_analyzed: total,
    frame_results,
    explanation,
    overall_risk_level:
      displayAiPct >= 85 ? 'critical' : displayAiPct >= 65 ? 'high' : displayAiPct >= 45 ? 'moderate' : 'low',
    temporal_consistency_score,
    analysis_quality: {
      frames_processed: total,
      frames_required_minimum: MIN_FRAMES_FOR_RELIABLE_VERDICT,
      timeline_coverage_percent: coverage,
      reliability_score: reliabilityScore,
      timeout_occurred: false,
      analysis_duration_ms: 0,
      low_frame_reliability: lowFrameReliability,
    },
    reliability_band: lowFrameReliability || reliabilityScore < 45 ? 'LOW' : reliabilityScore < 72 ? 'MEDIUM' : 'HIGH',
    forensic_summary,
    suspicious_segments: apiRefined.timeline.map((t) => ({
      start_ms: t.timestampMs,
      end_ms: t.timestampMs,
      note: t.note || t.label,
    })),
    parameterAnalysis: apiRefined.parameterAnalysis ?? null,
  };
}
