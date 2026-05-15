/**
 * Serialize / deserialize structured AI insights for fact-check history (SQLite).
 */

import type { ImageClassificationResult } from '../detection';

export type FactCheckInsightsPayload = {
  summary: string;
  reasoning: string[];
  detectedArtifacts: string[];
  recommendation?: string;
  displayLabel?: string;
  /** Persisted for floating screen capture rows (SQLite insights_json only). */
  detectionSource?: 'floating_overlay';
};

export function buildInsightsFromClassification(c: ImageClassificationResult): FactCheckInsightsPayload {
  const cloud = c.cloudImageScreening;
  if (cloud) {
    const reasoning = Array.isArray(cloud.reasoning)
      ? cloud.reasoning.map((x) => String(x).trim()).filter(Boolean)
      : [];
    const detectedArtifacts = Array.isArray(cloud.detectedArtifacts)
      ? cloud.detectedArtifacts.map((x) => String(x).trim()).filter(Boolean)
      : [];
    const summary =
      (typeof cloud.summary === 'string' && cloud.summary.trim()) ||
      (reasoning.length ? reasoning.slice(0, 2).join(' ') : '') ||
      (typeof c.explanation === 'string' ? c.explanation.trim().slice(0, 600) : '');
    return {
      summary: summary || '',
      reasoning,
      detectedArtifacts,
      ...(typeof cloud.recommendation === 'string' && cloud.recommendation.trim()
        ? { recommendation: cloud.recommendation.trim().slice(0, 1600) }
        : {}),
      ...(typeof cloud.displayLabel === 'string' && cloud.displayLabel.trim()
        ? { displayLabel: cloud.displayLabel.trim().slice(0, 80) }
        : {}),
    };
  }
  const ex = typeof c.explanation === 'string' ? c.explanation.trim() : '';
  if (ex) {
    return {
      summary: ex.slice(0, 500),
      reasoning: [ex],
      detectedArtifacts: [],
    };
  }
  return { summary: '', reasoning: [], detectedArtifacts: [] };
}

export function serializeFactCheckInsights(p: FactCheckInsightsPayload): string {
  try {
    const o: Record<string, unknown> = {
      summary: p.summary || '',
      reasoning: Array.isArray(p.reasoning) ? p.reasoning : [],
      detectedArtifacts: Array.isArray(p.detectedArtifacts) ? p.detectedArtifacts : [],
    };
    if (typeof p.recommendation === 'string' && p.recommendation.trim()) o.recommendation = p.recommendation.trim();
    if (typeof p.displayLabel === 'string' && p.displayLabel.trim()) o.displayLabel = p.displayLabel.trim();
    if (p.detectionSource === 'floating_overlay') o.detectionSource = 'floating_overlay';
    return JSON.stringify(o);
  } catch {
    return '{"summary":"","reasoning":[],"detectedArtifacts":[]}';
  }
}

export function parseFactCheckInsightsJson(raw: string | null | undefined): FactCheckInsightsPayload {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return { summary: '', reasoning: [], detectedArtifacts: [] };
  }
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const summary = typeof o.summary === 'string' ? o.summary.trim() : '';
    const reasoning = Array.isArray(o.reasoning)
      ? o.reasoning.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
      : typeof o.reasoning === 'string' && o.reasoning.trim()
        ? o.reasoning
            .split(/\n+/)
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
    const detectedArtifacts = Array.isArray(o.detectedArtifacts)
      ? o.detectedArtifacts
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim())
          .filter(Boolean)
      : typeof o.detected_artifacts === 'string' && o.detected_artifacts.trim()
        ? o.detected_artifacts
            .split(/[,;]\s*|\n+/)
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
    const recommendation =
      typeof o.recommendation === 'string' && o.recommendation.trim() ? o.recommendation.trim() : undefined;
    const displayLabel =
      typeof o.displayLabel === 'string' && o.displayLabel.trim() ? o.displayLabel.trim() : undefined;
    const detectionSource =
      o.detectionSource === 'floating_overlay' ? ('floating_overlay' as const) : undefined;
    const out: FactCheckInsightsPayload = { summary, reasoning, detectedArtifacts };
    if (recommendation) out.recommendation = recommendation;
    if (displayLabel) out.displayLabel = displayLabel;
    if (detectionSource) out.detectionSource = detectionSource;
    return out;
  } catch {
    return { summary: '', reasoning: [], detectedArtifacts: [] };
  }
}
