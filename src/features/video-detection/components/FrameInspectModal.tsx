/**
 * Modal: single frame inspection (classification + excerpt of explanation).
 */

import React from 'react';
import { Modal, View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { VideoFrameAnalysisResult } from '../types';
import { useTheme } from '../../../context/ThemeContext';
import { spacing, fontSize, fontWeight } from '../../../theme';

type Props = {
  visible: boolean;
  frame: VideoFrameAnalysisResult | null;
  onClose: () => void;
};

export function FrameInspectModal({ visible, frame, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={[styles.backdrop, { paddingTop: insets.top + spacing.lg }]}>
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.title, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
            Frame detail
          </Text>
          <ScrollView style={styles.body} showsVerticalScrollIndicator={false}>
            {frame ? (
              <>
                <Text style={[styles.meta, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                  t = {(frame.timestampMs / 1000).toFixed(2)}s · {frame.detectionResult} · {frame.confidence}%
                </Text>
                <Text style={[styles.meta, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                  Est. AI probability: {frame.aiProbabilityPercent}%
                </Text>
                {frame.explanation ? (
                  <Text style={[styles.bodyText, { color: colors.text, fontFamily: fontFamily.body }]}>
                    {frame.explanation}
                  </Text>
                ) : (
                  <Text style={{ color: colors.textTertiary, fontFamily: fontFamily.body }}>No explanation text.</Text>
                )}
              </>
            ) : null}
          </ScrollView>
          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, { backgroundColor: colors.primary }, pressed && { opacity: 0.9 }]}
          >
            <Text style={[styles.closeLabel, { color: colors.textInverse, fontFamily: fontFamily.body }]}>
              Close
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '78%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    padding: spacing.lg,
  },
  title: { fontSize: fontSize.lg, fontWeight: fontWeight.bold, marginBottom: spacing.md },
  body: { maxHeight: 360 },
  meta: { fontSize: fontSize.sm, marginBottom: spacing.xs },
  bodyText: { fontSize: fontSize.sm, marginTop: spacing.md, lineHeight: 22 },
  closeBtn: { marginTop: spacing.lg, paddingVertical: spacing.base, borderRadius: 12, alignItems: 'center' },
  closeLabel: { fontSize: fontSize.md, fontWeight: fontWeight.semibold },
});
