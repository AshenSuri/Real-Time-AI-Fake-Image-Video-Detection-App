/**
 * DetectionDetailsScreen: result summary, confidence ring, and explanatory copy for the last dashboard detection.
 * Labels come from the same engine as live overlay (simulation or on-device delegate), not necessarily the Fact Check cloud pipeline.
 */

import React, { useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Circle } from 'react-native-svg';
import { Header } from '../components/Header';
import { Card } from '../components/Card';
import { useTheme } from '../context/ThemeContext';
import { useAppStore } from '../context/AppStoreContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainStackParamList } from '../navigation/MainStack';
import type { DetectionResult } from '../store/detectionStore';
import { coerceUncertainToBinary, detectionResultDisplayLabel } from '../detection/classificationUtils';

const SIZE = 120;
const STROKE = 10;
const R = (SIZE - STROKE) / 2;

function explanationForDeviceResult(lastResult: DetectionResult, confidence: number): string {
  const pct = Math.round(confidence);
  const v = coerceUncertainToBinary(lastResult);
  if (v === 'authentic') {
    return (
      `The live detection snapshot scored Authentic with ${pct}% estimated confidence (rounded). ` +
      'Patterns are indicative only—they are not legal or forensic proof. Use Fact Checking for cloud-first image analysis.'
    );
  }
  return (
    `The live detection snapshot scored AI detected (synthetic/manipulated cues) with ${pct}% estimated confidence (rounded). ` +
    'Review visually and consider corroborating evidence. Fact Checking uploads still images to your backend when configured.'
  );
}

export function DetectionDetailsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'DetectionDetails'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const { detection } = useAppStore();

  const confidence = detection.confidence || 0;
  const hasResult = detection.lastResult != null;
  const lr = detection.lastResult;
  const lrBinary = lr != null ? coerceUncertainToBinary(lr) : null;
  const summaryMainColor =
    lrBinary === 'authentic' ? colors.success : lrBinary === 'ai_generated' ? colors.error : colors.warning;
  const summaryHeadline =
    lrBinary != null ? detectionResultDisplayLabel(lrBinary) : '—';

  const explanationBodyText = useMemo(() => {
    if (!hasResult || detection.lastResult == null) {
      return 'Run a detection from the dashboard, then open this screen.';
    }
    return explanationForDeviceResult(detection.lastResult!, confidence);
  }, [hasResult, detection.lastResult, confidence]);

  const circumference = 2 * Math.PI * R;
  const strokeDashoffset = circumference - (confidence / 100) * circumference;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header title="Detection details" subtitle="Last analysis" showBack onBack={() => navigation.goBack()} />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xxl }]}
        showsVerticalScrollIndicator={false}
      >
        <Card variant="elevated" padding="xl" style={styles.summaryCard}>
          <Text
            style={[
              styles.summaryTitle,
              {
                color: colors.text,
                fontFamily: fontFamily.headingBold,
                fontSize: fontSize.lg,
              },
            ]}
          >
            Result summary
          </Text>
          <Text
            style={[
              styles.summaryResult,
              {
                color: !hasResult ? colors.textTertiary : summaryMainColor,
                fontFamily: fontFamily.body,
                fontSize: fontSize.base,
              },
            ]}
          >
            {!hasResult ? 'No result yet' : summaryHeadline}
          </Text>
          <Text
            style={[
              styles.summarySub,
              {
                color: colors.textSecondary,
                fontFamily: fontFamily.body,
                fontSize: fontSize.sm,
              },
            ]}
          >
            {!hasResult
              ? 'Run detection from the dashboard, then open this screen again.'
              : lrBinary === 'authentic'
                ? 'Content appears human-origin according to the last live classification snapshot.'
                : 'Elevated synthetic cues in the live snapshot — review visually.'}
          </Text>
        </Card>

        <View style={styles.ringSection}>
          <View style={styles.ringWrap}>
            <Svg width={SIZE} height={SIZE} style={styles.ringSvg}>
              <Circle
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={R}
                stroke={colors.border}
                strokeWidth={STROKE}
                fill="none"
              />
              <Circle
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={R}
                stroke={colors.primary}
                strokeWidth={STROKE}
                fill="none"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
                transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
              />
            </Svg>
            <View style={StyleSheet.absoluteFillObject}>
              <View style={styles.ringCenter}>
                <Text
                  style={[
                    styles.ringValue,
                    {
                      color: colors.text,
                      fontFamily: fontFamily.headingBold,
                      fontSize: fontSize.xxl,
                    },
                  ]}
                >
                  {Math.round(confidence)}%
                </Text>
                <Text
                  style={[
                    styles.ringLabel,
                    {
                      color: colors.textSecondary,
                      fontFamily: fontFamily.body,
                      fontSize: fontSize.xs,
                    },
                  ]}
                >
                  Confidence
                </Text>
              </View>
            </View>
          </View>
        </View>

        <Card variant="outlined" padding="base" style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Ionicons name="hardware-chip-outline" size={22} color={colors.primary} />
            <Text
              style={[
                styles.sectionTitle,
                {
                  color: colors.text,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.md,
                  fontWeight: fontWeight.semibold,
                },
              ]}
            >
              On-device model
            </Text>
          </View>
          <Text
            style={[
              styles.bodyText,
              {
                color: colors.textSecondary,
                fontFamily: fontFamily.body,
                fontSize: fontSize.sm,
                lineHeight: 22,
              },
            ]}
          >
            This dashboard summary reflects the bundled live classifier when available (TFLite dev build), otherwise simulation. Fact Checking can use your backend API first when EXPO_PUBLIC_API_BASE_URL is set.
          </Text>
        </Card>

        <Card variant="outlined" padding="base" style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Ionicons name="document-text-outline" size={22} color={colors.primary} />
            <Text
              style={[
                styles.sectionTitle,
                {
                  color: colors.text,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.md,
                  fontWeight: fontWeight.semibold,
                },
              ]}
            >
              Explanation
            </Text>
          </View>
          <Text
            style={[
              styles.bodyText,
              {
                color: colors.textSecondary,
                fontFamily: fontFamily.body,
                fontSize: fontSize.sm,
                lineHeight: 22,
              },
            ]}
          >
            {explanationBodyText}
          </Text>
        </Card>

        <Card variant="outlined" padding="base" style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Ionicons name="code-outline" size={22} color={colors.accent} />
            <Text
              style={[
                styles.sectionTitle,
                {
                  color: colors.text,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.md,
                  fontWeight: fontWeight.semibold,
                },
              ]}
            >
              Metadata analysis
            </Text>
          </View>
          <View style={[styles.metaRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.metaKey, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Source</Text>
            <Text style={[styles.metaVal, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Screen capture</Text>
          </View>
          <View style={[styles.metaRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.metaKey, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Timestamp</Text>
            <Text style={[styles.metaVal, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Just now</Text>
          </View>
          <View style={[styles.metaRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.metaKey, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Model version</Text>
            <Text style={[styles.metaVal, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Bundled TFLite (on-device)</Text>
          </View>
          <View style={styles.metaRow}>
            <Text style={[styles.metaKey, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Frames analyzed</Text>
            <Text style={[styles.metaVal, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Dashboard session</Text>
          </View>
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: spacing.base },
  summaryCard: { marginBottom: spacing.xl },
  summaryTitle: { marginBottom: spacing.xs },
  summaryResult: { marginBottom: spacing.xs },
  summarySub: { lineHeight: 20 },
  ringSection: { alignItems: 'center', marginBottom: spacing.xxl },
  ringWrap: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  ringSvg: { position: 'absolute' },
  ringCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  ringValue: {},
  ringLabel: { marginTop: 2 },
  sectionCard: { marginBottom: spacing.base },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  sectionTitle: { marginLeft: spacing.sm },
  bodyText: {},
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
  },
  metaKey: {},
  metaVal: {},
});
