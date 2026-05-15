/**
 * "Parameter Analysis" — structured AI-style video cues (server-merged; not ground truth).
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import type { VideoDetectionAggregate, VideoTimelineMarker } from '../types';
import type { AiVideoParameterAnalysis } from '../aiVideoParameterAnalysisTypes';
import { useTheme } from '../../../context/ThemeContext';
import { spacing, fontSize, fontWeight } from '../../../theme';

type Props = {
  aggregate: VideoDetectionAggregate;
};

function Bullets({ items, color, fontFamily }: { items: string[]; color: string; fontFamily: string }) {
  if (!items.length) return null;
  return (
    <View style={styles.bullets}>
      {items.slice(0, 14).map((t, i) => (
        <Text key={i} style={[styles.bulletLine, { color, fontFamily }]}>
          • {t}
        </Text>
      ))}
    </View>
  );
}

function GroupTitle({ title, color, fontFamily }: { title: string; color: string; fontFamily: string }) {
  return (
    <Text style={[styles.groupTitle, { color, fontFamily }]}>
      {title}
    </Text>
  );
}

function TimelineBlock({ markers }: { markers: VideoTimelineMarker[] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  if (!markers.length) return null;
  return (
    <View style={styles.timelineBlock}>
      <Text style={[styles.groupTitle, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
        Analyzed frame timeline
      </Text>
      {markers.slice(0, 12).map((m, i) => (
        <Text key={i} style={[styles.timelineLine, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
          {(m.timestampMs / 1000).toFixed(1)}s · {m.label.replace(/_/g, ' ')} ({m.severity}){m.note ? ` — ${m.note}` : ''}
        </Text>
      ))}
    </View>
  );
}

function renderGroup(
  title: string,
  pa: AiVideoParameterAnalysis,
  key: keyof Pick<AiVideoParameterAnalysis, 'scene' | 'subject' | 'camera' | 'lighting' | 'quality'>,
  colors: { text: string; textSecondary: string; textTertiary: string; warning: string },
  fontFamily: { body: string; headingBold: string },
) {
  const block = pa[key];
  const rows: { label: string; value: string }[] = [];
  const aiLists: string[] = [];

  if (key === 'scene') {
    const s = block as AiVideoParameterAnalysis['scene'];
    if (s.location) rows.push({ label: 'Location', value: s.location });
    if (s.timeOfDay) rows.push({ label: 'Time of day', value: s.timeOfDay });
    if (s.visibleActivity) rows.push({ label: 'Activity', value: s.visibleActivity });
    if (s.environment.length) rows.push({ label: 'Environment', value: s.environment.join('; ') });
    aiLists.push(...s.aiIndicators);
  } else if (key === 'subject') {
    const s = block as AiVideoParameterAnalysis['subject'];
    if (s.characters) rows.push({ label: 'Characters', value: s.characters });
    if (s.clothing) rows.push({ label: 'Clothing', value: s.clothing });
    if (s.behavior) rows.push({ label: 'Behavior', value: s.behavior });
    aiLists.push(...s.naturalnessIssues);
  } else if (key === 'camera') {
    const s = block as AiVideoParameterAnalysis['camera'];
    if (s.movement) rows.push({ label: 'Movement', value: s.movement });
    if (s.framing) rows.push({ label: 'Framing', value: s.framing });
    if (s.depthOfField) rows.push({ label: 'Depth of field', value: s.depthOfField });
    if (s.motionQuality) rows.push({ label: 'Motion quality', value: s.motionQuality });
    aiLists.push(...s.aiIndicators);
  } else if (key === 'lighting') {
    const s = block as AiVideoParameterAnalysis['lighting'];
    if (s.lightingType) rows.push({ label: 'Lighting type', value: s.lightingType });
    if (s.mood) rows.push({ label: 'Mood', value: s.mood });
    if (s.colorStyle) rows.push({ label: 'Color style', value: s.colorStyle });
    aiLists.push(...s.inconsistencies);
  } else if (key === 'quality') {
    const s = block as AiVideoParameterAnalysis['quality'];
    if (s.visualStyle) rows.push({ label: 'Visual style', value: s.visualStyle });
    if (s.detailLevel) rows.push({ label: 'Detail level', value: s.detailLevel });
    if (s.renderingQuality) rows.push({ label: 'Rendering quality', value: s.renderingQuality });
    if (s.duration) rows.push({ label: 'Duration (hint)', value: s.duration });
    if (s.aspectRatio) rows.push({ label: 'Aspect ratio', value: s.aspectRatio });
    if (s.fps) rows.push({ label: 'FPS (hint)', value: s.fps });
    aiLists.push(...s.aiIndicators);
  }

  const hasContent = rows.length > 0 || aiLists.length > 0;
  if (!hasContent) return null;

  return (
    <View style={styles.group}>
      <GroupTitle title={title} color={colors.text} fontFamily={fontFamily.headingBold} />
      {rows.map((r, i) => (
        <Text key={i} style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
          <Text style={{ fontWeight: fontWeight.semibold, color: colors.text }}>{r.label}: </Text>
          {r.value}
        </Text>
      ))}
      {aiLists.length ? (
        <>
          <Text style={[styles.subLabel, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
            {key === 'subject'
              ? 'Naturalness / subject issues'
              : key === 'lighting'
                ? 'Inconsistencies & lighting cues'
                : 'Suspected indicators (not proof)'}
          </Text>
          <Bullets items={aiLists} color={colors.warning} fontFamily={fontFamily.body} />
        </>
      ) : null}
    </View>
  );
}

export function ParameterAnalysisSection({ aggregate }: Props) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const pa = aggregate.parameterAnalysis;
  if (!pa) return null;

  const verdict = aggregate.videoVerdict?.replace(/_/g, ' ') ?? '—';
  const conf =
    typeof aggregate.confidence01 === 'number'
      ? `${Math.round(Math.min(100, Math.max(0, aggregate.confidence01 * 100)))}%`
      : `${aggregate.confidence}%`;

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
        Parameter analysis
      </Text>
      <Text style={[styles.disclaimer, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
        Grouped cues compared to typical AI-generation parameters. This is not 100% accurate — professional and phone
        footage can look polished. Prefer &quot;likely AI-generated&quot; language when uncertain.
      </Text>
      <Text style={[styles.verdictLine, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Screening verdict: {verdict} · confidence {conf}
      </Text>

      {renderGroup('Scene', pa, 'scene', colors, fontFamily)}
      {renderGroup('Subject', pa, 'subject', colors, fontFamily)}
      {renderGroup('Camera', pa, 'camera', colors, fontFamily)}
      {renderGroup('Lighting', pa, 'lighting', colors, fontFamily)}
      {renderGroup('Quality', pa, 'quality', colors, fontFamily)}

      <TimelineBlock markers={aggregate.timelineMarkers ?? []} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: spacing.lg,
    marginTop: spacing.lg,
  },
  title: { fontSize: fontSize.md, fontWeight: fontWeight.bold, marginBottom: spacing.sm },
  disclaimer: { fontSize: fontSize.sm, lineHeight: 20, marginBottom: spacing.md },
  verdictLine: { fontSize: fontSize.sm, marginBottom: spacing.md },
  group: { marginTop: spacing.md },
  groupTitle: { fontSize: fontSize.sm, fontWeight: fontWeight.bold, marginBottom: spacing.xs },
  kv: { fontSize: fontSize.sm, lineHeight: 20, marginTop: spacing.xs },
  subLabel: { fontSize: fontSize.xs, marginTop: spacing.sm, marginBottom: spacing.xs },
  bullets: { marginLeft: spacing.xs },
  bulletLine: { fontSize: fontSize.sm, lineHeight: 20, marginTop: 2 },
  timelineBlock: { marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(128,128,128,0.35)' },
  timelineLine: { fontSize: fontSize.sm, lineHeight: 20, marginTop: spacing.xs },
});
