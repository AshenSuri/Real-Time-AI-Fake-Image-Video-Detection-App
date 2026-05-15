/**
 * Final verdict badge + confidence meter + structured screening summary (no raw JSON).
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import type { VideoDetectionAggregate } from '../types';
import { useTheme } from '../../../context/ThemeContext';
import { detectionResultDisplayLabel } from '../../../detection/classificationUtils';
import { spacing, fontSize, fontWeight } from '../../../theme';
import { Card } from '../../../components/Card';
import { UNCERTAIN_MEDIA_COPY } from '../../../services/aiDetectionApi';

function verdictDisplay(aggregate: VideoDetectionAggregate): string {
  if (aggregate.videoVerdict) {
    return aggregate.videoVerdict.replace(/_/g, ' ');
  }
  return detectionResultDisplayLabel(aggregate.final_result);
}

function formatVerdictLabel(raw: string): string {
  return raw.replace(/_/g, ' ');
}

type Props = {
  aggregate: VideoDetectionAggregate;
};

export function VideoResultSummary({ aggregate }: Props) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const label = verdictDisplay(aggregate);
  const isAi = aggregate.final_result === 'ai_generated';
  const isUncertain = aggregate.final_result === 'uncertain';
  const verdictColor = isAi ? colors.error : isUncertain ? colors.warning : colors.success;
  const barColor = verdictColor;
  const confPct =
    typeof aggregate.confidence01 === 'number'
      ? Math.round(Math.min(100, Math.max(0, aggregate.confidence01 * 100)))
      : aggregate.confidence;

  const summaryText =
    (aggregate.screeningSummary && aggregate.screeningSummary.trim()) ||
    (aggregate.forensic_summary?.trim() ?? '');

  const authSignals = aggregate.screeningAuthenticitySignals?.length
    ? aggregate.screeningAuthenticitySignals
    : [];

  return (
    <Card variant="glass" padding="lg" style={styles.wrap}>
      <View style={[styles.badge, { backgroundColor: verdictColor + '22' }]}>
        <Text
          style={[
            styles.badgeText,
            { color: verdictColor, fontFamily: fontFamily.headingBold },
          ]}
        >
          {label}
        </Text>
      </View>
      <Text style={[styles.sub, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Confidence {confPct}% · AI probability index {aggregate.ai_probability_percent}% · Risk:{' '}
        {aggregate.overall_risk_level}
      </Text>
      {isUncertain ? (
        <Text style={[styles.uncertainBanner, { color: colors.warning, fontFamily: fontFamily.body }]}>
          {UNCERTAIN_MEDIA_COPY}
        </Text>
      ) : null}
      <Text style={[styles.sub, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
        High-AI frames (≥62%): {aggregate.ai_frame_count} · Suspicious (≥42%): {aggregate.suspicious_frame_count} /{' '}
        {aggregate.total_frames_analyzed} · Consistency: {(aggregate.temporal_consistency_score * 100).toFixed(0)}%
      </Text>
      {aggregate.reliability_band ? (
        <Text style={[styles.sub, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
          Reliability band: {aggregate.reliability_band}
          {aggregate.dominant_subject_type ? ` · Subject: ${aggregate.dominant_subject_type}` : ''}
        </Text>
      ) : null}
      {aggregate.analysis_quality ? (
        <Text style={[styles.sub, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
          Reliability {aggregate.analysis_quality.reliability_score}/100 · Timeline coverage ~{' '}
          {aggregate.analysis_quality.timeline_coverage_percent}%
          {aggregate.analysis_quality.low_frame_reliability ? ' · Limited evidence.' : ''}
        </Text>
      ) : null}
      <View style={[styles.meterTrack, { backgroundColor: colors.border }]}>
        <View style={[styles.meterFill, { width: `${confPct}%`, backgroundColor: barColor }]} />
      </View>

      {summaryText ? (
        <Text style={[styles.sectionBody, { color: colors.text, fontFamily: fontFamily.body }]}>
          {summaryText}
        </Text>
      ) : null}

      {aggregate.uncertaintyNotice ? (
        <Text style={[styles.warn, { color: colors.warning, fontFamily: fontFamily.body }]}>
          {aggregate.uncertaintyNotice}
        </Text>
      ) : null}

      {aggregate.riskFactors && aggregate.riskFactors.length > 0 ? (
        <View style={styles.block}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
            Risk factors
          </Text>
          {aggregate.riskFactors.slice(0, 10).map((r, i) => (
            <Text
              key={`rf-${i}`}
              style={[styles.bullet, { color: colors.textSecondary, fontFamily: fontFamily.body }]}
            >
              • {r}
            </Text>
          ))}
        </View>
      ) : null}

      {authSignals.length > 0 ? (
        <View style={styles.block}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
            Authenticity signals
          </Text>
          {authSignals.slice(0, 10).map((r, i) => (
            <Text
              key={`as-${i}`}
              style={[styles.bullet, { color: colors.textSecondary, fontFamily: fontFamily.body }]}
            >
              • {r}
            </Text>
          ))}
        </View>
      ) : null}

      {aggregate.limitations && aggregate.limitations.length > 0 ? (
        <View style={styles.block}>
          <Text style={[styles.sectionTitle, { color: colors.textTertiary, fontFamily: fontFamily.headingBold }]}>
            Limitations
          </Text>
          {aggregate.limitations.slice(0, 8).map((r, i) => (
            <Text
              key={`lim-${i}`}
              style={[styles.bullet, { color: colors.textTertiary, fontFamily: fontFamily.body }]}
            >
              • {r}
            </Text>
          ))}
        </View>
      ) : null}

      {aggregate.timelineMarkers && aggregate.timelineMarkers.length > 0 ? (
        <View style={styles.block}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
            Sample timeline
          </Text>
          {aggregate.timelineMarkers.map((m, i) => (
            <Text
              key={`tl-${m.timestampMs}-${i}`}
              style={[styles.bullet, { color: colors.textSecondary, fontFamily: fontFamily.body }]}
            >
              • {(m.timestampMs / 1000).toFixed(1)}s — {formatVerdictLabel(m.label)}
              {typeof m.note === 'string' && m.note.trim() ? ` — ${m.note.trim()}` : ''}
            </Text>
          ))}
        </View>
      ) : null}

      {aggregate.frame_results && aggregate.frame_results.length > 0 ? (
        <View style={styles.block}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
            Per-frame results
          </Text>
          {aggregate.frame_results.map((fr) => (
            <View
              key={`fr-${fr.frameIndex}-${fr.timestampMs}`}
              style={[styles.frameRow, { borderColor: colors.border }]}
            >
              <Text style={[styles.frameMeta, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                #{fr.frameIndex + 1} · {(fr.timestampMs / 1000).toFixed(1)}s ·{' '}
                {fr.internal_class ? formatVerdictLabel(fr.internal_class) : fr.detectionResult}
                {' · '}
                {fr.confidence}%
              </Text>
              {fr.explanation ? (
                <Text style={[styles.frameExplain, { color: colors.text, fontFamily: fontFamily.body }]}>
                  {fr.explanation}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {aggregate.explanation?.trim() ? (
        <Text style={[styles.explain, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
          {aggregate.explanation.trim()}
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.lg },
  badge: { alignSelf: 'flex-start', paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: 999 },
  badgeText: { fontSize: fontSize.md, fontWeight: fontWeight.bold },
  sub: { fontSize: fontSize.sm, marginTop: spacing.sm, lineHeight: 20 },
  uncertainBanner: { fontSize: fontSize.sm, marginTop: spacing.md, lineHeight: 22, fontWeight: fontWeight.semibold },
  sectionTitle: { fontSize: fontSize.sm, marginTop: spacing.md, fontWeight: fontWeight.semibold },
  sectionBody: { fontSize: fontSize.sm, marginTop: spacing.md, lineHeight: 22 },
  block: { marginTop: spacing.sm },
  bullet: { fontSize: fontSize.sm, marginTop: spacing.xs, lineHeight: 20 },
  frameRow: {
    marginTop: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
    borderRadius: 10,
  },
  frameMeta: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold },
  frameExplain: { fontSize: fontSize.sm, marginTop: spacing.xs, lineHeight: 20 },
  meterTrack: { height: 10, borderRadius: 5, marginTop: spacing.md, overflow: 'hidden' },
  meterFill: { height: '100%', borderRadius: 5 },
  warn: { fontSize: fontSize.sm, marginTop: spacing.md, lineHeight: 20, fontWeight: fontWeight.semibold },
  explain: { fontSize: fontSize.sm, marginTop: spacing.md, lineHeight: 22 },
});
