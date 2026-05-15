/**
 * Horizontal strip: one cell per analyzed frame; AI-leaning frames highlighted.
 */

import React from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import type { VideoFrameAnalysisResult } from '../types';
import { useTheme } from '../../../context/ThemeContext';
import { spacing, fontSize } from '../../../theme';

type Props = {
  frames: VideoFrameAnalysisResult[];
  selectedIndex: number | null;
  onSelectFrame: (index: number) => void;
};

export function FrameTimeline({ frames, selectedIndex, onSelectFrame }: Props) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;

  if (!frames.length) return null;

  return (
    <View style={styles.wrap}>
      <Text style={[styles.title, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Frame timeline
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {frames.map((f, i) => {
          const suspicious =
            f.detectionResult === 'ai_generated' ||
            (f.detectionResult === 'uncertain' && f.aiProbabilityPercent >= 44);
          const selected = selectedIndex === i;
          return (
            <Pressable
              key={`${f.frameIndex}-${f.timestampMs}`}
              onPress={() => onSelectFrame(i)}
              style={[
                styles.cell,
                {
                  borderColor: selected ? colors.primary : colors.border,
                  backgroundColor: suspicious ? colors.error + '22' : colors.surface,
                },
              ]}
            >
              <Text style={[styles.cellLabel, { color: colors.text, fontFamily: fontFamily.body }]}>
                {(f.timestampMs / 1000).toFixed(1)}s
              </Text>
              <View style={[styles.dot, { backgroundColor: suspicious ? colors.error : colors.success }]} />
              <Text style={[styles.pct, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
                {f.aiProbabilityPercent}%
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.lg },
  title: { fontSize: fontSize.sm, marginBottom: spacing.sm },
  row: { gap: spacing.sm, paddingRight: spacing.lg },
  cell: {
    width: 72,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
  },
  cellLabel: { fontSize: fontSize.xs },
  dot: { width: 8, height: 8, borderRadius: 4, marginVertical: 4 },
  pct: { fontSize: 10 },
});
