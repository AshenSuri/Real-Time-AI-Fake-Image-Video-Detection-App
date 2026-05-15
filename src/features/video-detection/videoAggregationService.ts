/**
 * Aggregates per-frame classifications: forensic thresholds, median / ratio rules, reliability.
 */

import {
  MIN_FRAMES_FOR_RELIABLE_VERDICT,
  timelineCoveragePercent,
} from '../../utils/videoFramePlan';
import type { VideoFrameAnalysisResult, VideoDetectionAggregate, VideoOverallRiskLevel } from './types';

const AI_FRAME_PCT = 62;
const SUSPICIOUS_FRAME_PCT = 42;

function riskFromAiPercent(p: number): VideoOverallRiskLevel {
  if (p >= 85) return 'critical';
  if (p >= 65) return 'high';
  if (p >= 45) return 'moderate';
  return 'low';
}

function frameAiProbability(f: VideoFrameAnalysisResult): number {
  return f.aiProbabilityPercent / 100;
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  if (!s.length) return 0;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function keepNonOutlierIndices(scores: number[]): Set<number> {
  if (scores.length < 8) return new Set(scores.map((_, i) => i));
  const med = median(scores);
  const devs = scores.map((x) => Math.abs(x - med));
  const mad = median(devs) || 1;
  const keep = new Set<number>();
  for (let i = 0; i < scores.length; i++) {
    if (Math.abs(scores[i]! - med) <= 2.8 * mad) keep.add(i);
  }
  return keep.size >= Math.max(4, Math.floor(scores.length * 0.5)) ? keep : new Set(scores.map((_, i) => i));
}

function frameWeight(f: VideoFrameAnalysisResult): number {
  return Math.sqrt((typeof f.confidence === 'number' ? f.confidence : 50) / 100 + 0.06);
}

function normFc(s?: string): string {
  return (s ?? '').trim().toUpperCase();
}

function hasSynthCloneIndicator(f: VideoFrameAnalysisResult): boolean {
  const fc = normFc(f.frame_class || f.internal_class);
  if (
    fc === 'AI_GENERATED_VIDEO' ||
    fc === 'AI_ANIMATED_SYNTHETIC' ||
    fc === 'DEEPFAKE_FACE_SWAP' ||
    fc === 'AI_AVATAR_OR_CLONE'
  ) {
    return true;
  }
  const sub = (f.detected_subject_type ?? '').toLowerCase();
  return sub === 'anthropomorphic_animal' || sub === 'public_figure_clone';
}

/**
 * Gemini-style boost: anthropomorphic clone / animated synthetic with high confidence.
 */
function forensicStrongAiBoost(f: VideoFrameAnalysisResult): boolean {
  const c = typeof f.confidence === 'number' ? f.confidence : 50;
  const sub = (f.detected_subject_type ?? '').toLowerCase();
  const fc = normFc(f.frame_class || f.internal_class);
  if (sub === 'anthropomorphic_animal' || sub === 'public_figure_clone') {
    return c >= 75 || f.aiProbabilityPercent >= 65;
  }
  if (fc === 'AI_ANIMATED_SYNTHETIC' || fc === 'AI_AVATAR_OR_CLONE') {
    return c >= 75 && f.aiProbabilityPercent >= 45;
  }
  return false;
}

function dominantField(frames: VideoFrameAnalysisResult[], key: 'detected_subject_type' | 'frame_class'): string | undefined {
  const counts = new Map<string, number>();
  for (const f of frames) {
    const v = typeof f[key] === 'string' ? String(f[key]).trim() : '';
    if (!v || v.toLowerCase() === 'unknown') continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestN = 0;
  for (const [k, n] of counts) {
    if (n > bestN) {
      bestN = n;
      best = k;
    }
  }
  return best;
}

function consensusInternalClass(frames: VideoFrameAnalysisResult[]): string | undefined {
  const order = [
    'AI_ANIMATED_SYNTHETIC',
    'AI_AVATAR_OR_CLONE',
    'AI_GENERATED_VIDEO',
    'DEEPFAKE_FACE_SWAP',
    'HEAVILY_EDITED_OR_FILTERED',
    'SOCIAL_MEDIA_REUPLOAD',
    'REAL_CAMERA_CAPTURE',
    'INCONCLUSIVE',
  ];
  const pick = [...frames].sort((a, b) => b.aiProbabilityPercent - a.aiProbabilityPercent)[0];
  const fc = normFc(pick?.internal_class || pick?.frame_class);
  if (fc && order.includes(fc)) return fc;

  /** Majority weighted toward AI-ish classes */
  const tallies = new Map<string, number>();
  for (const f of frames) {
    const c = normFc(f.internal_class || f.frame_class);
    if (!c) continue;
    tallies.set(c, (tallies.get(c) ?? 0) + f.aiProbabilityPercent / 100);
  }
  let best = '';
  let score = -1;
  for (const [k, sc] of tallies) {
    const pri = order.indexOf(k);
    const adj = pri >= 0 ? (order.length - pri) * 0.05 : 0;
    const total = sc + adj;
    if (total > score) {
      score = total;
      best = k;
    }
  }
  return best || undefined;
}

function reliabilityBandFromScore(score: number, lowFrames: boolean): 'LOW' | 'MEDIUM' | 'HIGH' {
  if (lowFrames || score < 40) return 'LOW';
  if (score < 70) return 'MEDIUM';
  return 'HIGH';
}

/**
 * Forensic ratios, median thresholds, conservative Authentic gate.
 */
export function aggregateVideoFrameResults(
  frames: VideoFrameAnalysisResult[],
  durationMs: number,
  sampleTimestampsMs?: number[],
): VideoDetectionAggregate {
  if (!frames.length) {
    throw new Error('[videoAggregation] No frame results to aggregate.');
  }

  const ts =
    sampleTimestampsMs && sampleTimestampsMs.length
      ? sampleTimestampsMs
      : frames.map((f) => f.timestampMs);

  const aiScores = frames.map((f) => f.aiProbabilityPercent);
  const medianAiPct = median(aiScores);
  const aiFracScores = frames.map(frameAiProbability);

  const kept = keepNonOutlierIndices(aiFracScores);
  const filtered = frames.filter((_, i) => kept.has(i));

  let sumW = 0;
  let sumAi = 0;
  for (const f of filtered) {
    const w = frameWeight(f);
    sumW += w;
    sumAi += frameAiProbability(f) * w;
  }
  const meanAi = sumW > 0 ? sumAi / sumW : median(aiFracScores);
  const blendedAi = Math.max(0, Math.min(1, meanAi * 0.62 + median(aiFracScores) * 0.38));

  const total = frames.length;
  const ai_frame_count = frames.filter((f) => f.aiProbabilityPercent >= AI_FRAME_PCT).length;
  const suspicious_frame_count = frames.filter((f) => f.aiProbabilityPercent >= SUSPICIOUS_FRAME_PCT).length;

  const strongForensicBoost = frames.some(forensicStrongAiBoost);
  const anySynth = frames.some(hasSynthCloneIndicator);

  let displayAiPct = Math.round(blendedAi * 100);
  if (strongForensicBoost) displayAiPct = Math.max(displayAiPct, medianAiPct, Math.round(medianAiPct * 1.08));
  if (frames.some((f) => (f.detected_subject_type ?? '').toLowerCase() === 'anthropomorphic_animal')) {
    displayAiPct = Math.max(displayAiPct, 85);
  }

  const suspiciousRatio = suspicious_frame_count / total;
  const aiRatio = ai_frame_count / total;

  const meanForVar = aiScores.reduce((s, v) => s + v, 0) / Math.max(aiScores.length, 1);
  const variance =
    aiScores.reduce((s, v) => s + (v - meanForVar) ** 2, 0) / Math.max(aiScores.length, 1);
  const temporal_consistency_score = Math.max(0, Math.min(1, 1 - Math.sqrt(variance / 100) * 2));

  const lowFrameReliability = total < MIN_FRAMES_FOR_RELIABLE_VERDICT;
  const coverage = timelineCoveragePercent(ts, durationMs);

  let reliabilityScore =
    Math.min(38, (total / Math.max(MIN_FRAMES_FOR_RELIABLE_VERDICT, 1)) * 28) +
    Math.min(32, coverage * 0.32) +
    Math.min(18, temporal_consistency_score * 18);
  if (suspiciousRatio > 0 && suspiciousRatio < 1) reliabilityScore += 4;
  if (lowFrameReliability) reliabilityScore = Math.min(reliabilityScore, 38);
  reliabilityScore = Math.max(0, Math.min(100, Math.round(reliabilityScore)));

  const reliability_band = reliabilityBandFromScore(reliabilityScore, lowFrameReliability);

  let final_result: VideoDetectionAggregate['final_result'];
  let confidence: number;

  if (total < 6) {
    final_result = 'uncertain';
    confidence = Math.min(52, Math.max(38, Math.round(45 + Math.abs(displayAiPct - 50) * 0.12)));
    displayAiPct = Math.min(100, Math.max(displayAiPct, medianAiPct));
  } else if (aiRatio >= 0.25) {
    final_result = 'ai_generated';
    confidence = Math.round(Math.max(displayAiPct, medianAiPct, 72));
  } else if (suspiciousRatio >= 0.4) {
    if (medianAiPct >= 50) {
      final_result = 'ai_generated';
      confidence = Math.round(Math.max(medianAiPct, displayAiPct * 0.92, 62));
    } else {
      final_result = 'uncertain';
      confidence = Math.round(Math.min(58, Math.max(44, 50 + suspiciousRatio * 12)));
    }
  } else if (medianAiPct >= 65) {
    final_result = 'ai_generated';
    confidence = Math.round(Math.max(medianAiPct, displayAiPct * 0.95, 70));
  } else if (
    strongForensicBoost &&
    (medianAiPct >= 40 ||
      ai_frame_count >= 2 ||
      frames.some((f) => (f.detected_subject_type ?? '').toLowerCase() === 'anthropomorphic_animal'))
  ) {
    final_result = 'ai_generated';
    confidence = Math.round(Math.max(75, medianAiPct, displayAiPct));
  } else if (
    total >= 8 &&
    medianAiPct < 28 &&
    ai_frame_count === 0 &&
    !anySynth &&
    suspicious_frame_count <= Math.ceil(total * 0.12)
  ) {
    final_result = 'authentic';
    confidence = Math.round(Math.min(94, Math.max(72, 100 - blendedAi * 100)));
  } else if (medianAiPct >= 58 && suspicious_frame_count >= 2) {
    final_result = 'ai_generated';
    confidence = Math.round(Math.max(62, medianAiPct));
  } else if (medianAiPct < 32 && ai_frame_count === 0 && !anySynth) {
    final_result = 'uncertain';
    confidence = Math.round(48 + (35 - medianAiPct) * 0.35);
  } else {
    final_result = 'uncertain';
    confidence = Math.round(50 + Math.min(22, Math.abs(displayAiPct - 50) * 0.4));
  }

  confidence = Math.max(0, Math.min(98, confidence));
  /** Never emit Authentic under insufficient frames */
  if (total < 8 && final_result === 'authentic') {
    final_result = 'uncertain';
    confidence = Math.min(confidence, 52);
  }

  const topReasons = frames
    .filter((f) => f.explanation?.trim())
    .slice(0, 4)
    .map(
      (f) =>
        `Frame #${f.frameIndex + 1} @ ${(f.timestampMs / 1000).toFixed(1)}s: ${f.explanation!.trim().slice(0, 200)}`,
    )
    .join('\n');

  const compression_warning =
    'Social media compression, TikTok watermark, and captions were ignored as standalone AI evidence.';

  const coverageLine = `Timeline coverage ~${coverage}% of video span.`;
  const reliabilityLine =
    lowFrameReliability
      ? `\nReliability is limited: only ${total} usable frame(s) (minimum recommended ${MIN_FRAMES_FOR_RELIABLE_VERDICT}); verdict Inconclusive.`
      : `\nReliability score ${reliabilityScore}/100 (${reliability_band}, ${coverageLine})`;

  const explanation = [
    `Analyzed ${total} frame(s). Blended AI probability (display): ${displayAiPct}%; median frame P(AI): ${Math.round(medianAiPct)}%.`,
    `${compression_warning}`,
    `High-AI frames (≥${AI_FRAME_PCT}%): ${ai_frame_count} · Suspicious frames (≥${SUSPICIOUS_FRAME_PCT}%): ${suspicious_frame_count}.`,
    `Temporal consistency: ${(temporal_consistency_score * 100).toFixed(0)}%.`,
    reliabilityLine,
    topReasons ? `\nNotable frame notes:\n${topReasons}` : '',
  ]
    .join('\n')
    .trim();

  const verdictLabel =
    final_result === 'ai_generated'
      ? 'AI-generated'
      : final_result === 'authentic'
        ? 'Authentic'
        : 'Inconclusive';

  const forensic_summary = [
    verdictLabel + ` · ${confidence}% confidence`,
    `${reliability_band} reliability (${reliabilityScore}/100)`,
    `${ai_frame_count} high-AI frames, ${suspicious_frame_count} suspicious`,
    suspicious_frame_count ? `${suspicious_frame_count} frame(s) ≥${SUSPICIOUS_FRAME_PCT}% P(AI)` : 'Few frames exceeded suspicion threshold',
  ].join(' · ');

  const analysis_quality = {
    frames_processed: total,
    frames_required_minimum: MIN_FRAMES_FOR_RELIABLE_VERDICT,
    timeline_coverage_percent: coverage,
    reliability_score: reliabilityScore,
    timeout_occurred: false,
    analysis_duration_ms: 0,
    low_frame_reliability: lowFrameReliability,
  };

  return {
    duration_ms: Math.max(0, Math.floor(durationMs)),
    final_result,
    internal_class: consensusInternalClass(frames),
    dominant_subject_type: dominantField(frames, 'detected_subject_type'),
    source_context: 'tiktok_or_social_media',
    compression_warning,
    ai_frame_count,
    suspicious_frame_count,
    ai_probability_percent: displayAiPct,
    confidence,
    total_frames_analyzed: total,
    frame_results: frames,
    explanation,
    overall_risk_level: riskFromAiPercent(displayAiPct),
    temporal_consistency_score,
    analysis_quality,
    reliability_band,
    forensic_summary,
    suspicious_segments: [],
  };
}
