/**
 * Progress line + label for multi-stage video analysis.
 */

import React from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import type { VideoProcessingProgress } from '../types';
import { useTheme } from '../../../context/ThemeContext';
import { spacing, fontSize } from '../../../theme';

type Props = {
  progress: VideoProcessingProgress | null;
  busy: boolean;
};

export function VideoAnalysisProgress({ progress, busy }: Props) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;

  if (!busy && !progress) return null;

  const total = Math.max(progress?.total ?? 1, 1);
  const cur = Math.min(progress?.current ?? 0, total);
  const frac = progress?.stage === 'done' ? 1 : cur / total;

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={styles.row}>
        {busy ? <ActivityIndicator color={colors.primary} style={{ marginRight: spacing.sm }} /> : null}
        <Text style={[styles.text, { color: colors.text, fontFamily: fontFamily.body }]}>
          {progress?.message ??
            (progress?.stage === 'prepare'
              ? 'Preparing video…'
              : progress?.stage === 'probe'
                ? 'Preparing video…'
                : progress?.stage === 'upload'
                  ? `Preparing frames for analysis… ${cur}/${total}`
                  : progress?.stage === 'select'
                    ? 'Selecting frames…'
                    : progress?.stage === 'aggregate'
                      ? 'Combining results…'
                      : progress?.stage === 'persist'
                        ? 'Saving result…'
                        : progress?.stage === 'analyze'
                          ? `Analyzing frames… ${cur}/${total}`
                          : progress?.stage === 'extract'
                            ? 'Extracting frames…'
                            : progress?.stage === 'done'
                              ? 'Analysis complete.'
                              : 'Working…')}
        </Text>
      </View>
      <View style={[styles.track, { backgroundColor: colors.border }]}>
        <View style={[styles.fill, { width: `${Math.round(frac * 100)}%`, backgroundColor: colors.primary }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing.base,
    marginTop: spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  text: { flex: 1, fontSize: fontSize.sm },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
});
