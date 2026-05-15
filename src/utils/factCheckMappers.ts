/**
 * Maps SQLite `fact_checks` rows to navigation / UI record shape.
 */

import type { RecordDetailParam } from '../navigation/MainStack';
import { parseFactCheckInsightsJson } from './factCheckInsights';

export type FactCheckRow = {
  id: number;
  media_uri: string;
  media_type: string;
  media_name: string | null;
  media_size: number | null;
  prediction_label: string | null;
  confidence: number | null;
  frame_count: number | null;
  processing_time: number | null;
  created_at: string;
  insights_json: string | null;
};

export function predictionLabelToDetectionResult(
  label: string | null | undefined,
): 'authentic' | 'ai_generated' | 'uncertain' {
  const u = String(label ?? '').toUpperCase();
  if (u === 'REAL') return 'authentic';
  if (u === 'FAKE') return 'ai_generated';
  return 'uncertain';
}

export function factCheckRowToRecordDetailParam(row: FactCheckRow): RecordDetailParam {
  const result = predictionLabelToDetectionResult(row.prediction_label);
  const when = row.created_at ? new Date(row.created_at) : new Date();
  const mediaType: 'image' | 'video' = row.media_type === 'video' ? 'video' : 'image';

  const fc =
    typeof row.frame_count === 'number' && Number.isFinite(row.frame_count) ? row.frame_count : null;

  const proc =
    typeof row.processing_time === 'number' && Number.isFinite(row.processing_time)
      ? row.processing_time
      : null;

  const framesNote = mediaType === 'video' && fc != null ? ` · ${fc} frames` : '';
  const timeNote =
    mediaType === 'video' && proc != null ? ` · ${proc.toFixed(1)}s` : '';

  const insights = parseFactCheckInsightsJson(row.insights_json);
  const hasStructured =
    (insights.summary && insights.summary.length > 0) ||
    (insights.reasoning && insights.reasoning.length > 0) ||
    (insights.detectedArtifacts && insights.detectedArtifacts.length > 0) ||
    Boolean(insights.recommendation && insights.recommendation.length > 0);

  const detectionSource = insights.detectionSource === 'floating_overlay' ? 'floating_overlay' : undefined;

  return {
    id: String(row.id),
    title: row.media_name?.trim() || `Fact check #${row.id}`,
    summary: `Stored result: ${row.prediction_label || 'UNKNOWN'} (${Math.round(Number(row.confidence) || 0)}% confidence).${framesNote}${timeNote}`,
    date: when.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    time: when.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    result,
    type: mediaType,
    imageUrl: row.media_uri,
    confidence: typeof row.confidence === 'number' ? row.confidence : Number(row.confidence) || 0,
    ...(detectionSource ? { detectionSource } : {}),
    ...(hasStructured
      ? {
          aiSummary: insights.summary || undefined,
          reasoning: insights.reasoning.length ? insights.reasoning : undefined,
          detectedArtifacts: insights.detectedArtifacts.length ? insights.detectedArtifacts : undefined,
          ...(insights.recommendation ? { recommendation: insights.recommendation } : {}),
          ...(insights.displayLabel ? { displayLabel: insights.displayLabel } : {}),
          explanation: [
            insights.summary,
            insights.reasoning.length ? `Reasoning:\n${insights.reasoning.map((r) => `• ${r}`).join('\n')}` : '',
            insights.detectedArtifacts.length
              ? `Detected indicators:\n${insights.detectedArtifacts.map((r) => `• ${r}`).join('\n')}`
              : '',
            insights.recommendation ? `Recommendation:\n${insights.recommendation}` : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
        }
      : {}),
    ...(fc != null ? { frameCount: fc } : {}),
    ...(mediaType === 'video' && proc != null ? { processingTimeSeconds: proc } : {}),
  };
}
