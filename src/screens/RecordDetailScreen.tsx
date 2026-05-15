/**
 * RecordDetailScreen: full overview of one content record.
 * Shows result, explanation when available, Share and Download.
 */

import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Image, Share as RNShare, Pressable, ActivityIndicator } from 'react-native';
import { ExpoVideoEmbed } from '../components/ExpoVideoEmbed';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import { Header } from '../components/Header';
import { Card } from '../components/Card';
import { FullScreenImageViewer } from '../components/FullScreenImageViewer';
import { useTheme } from '../context/ThemeContext';
import { useConfirmModal } from '../context/ConfirmModalContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainStackParamList, RecordDetailParam } from '../navigation/MainStack';
import type { DetectionResult } from '../store/detectionStore';
import { getFactCheckById } from '../services/factCheckService';
import { factCheckRowToRecordDetailParam, type FactCheckRow } from '../utils/factCheckMappers';
import {
  coerceUncertainToBinary,
  detectionResultDisplayLabel,
  detectionSourceDisplayLabel,
} from '../detection/classificationUtils';

const WATERMARK = 'Verified with Delulu';
const APP_WATERMARK_LINE = '\n\n— ' + WATERMARK + ' · AI content detection';

type RecordDetailRouteProp = RouteProp<MainStackParamList, 'RecordDetail'>;

const NO_EXPLANATION = 'No detailed explanation was returned for this classification.';

export function RecordDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'RecordDetail'>>();
  const route = useRoute<RecordDetailRouteProp>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { showConfirm } = useConfirmModal();
  const { colors, fontFamily } = theme;

  const recordParam = route.params && 'record' in route.params ? route.params.record : undefined;
  const factCheckIdParam = route.params && 'factCheckId' in route.params ? route.params.factCheckId : undefined;

  const [record, setRecord] = useState<RecordDetailParam | null>(recordParam ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(factCheckIdParam && !recordParam));

  useEffect(() => {
    if (recordParam) {
      setRecord(recordParam);
      setLoadError(null);
      setLoading(false);
      return;
    }
    if (!factCheckIdParam) {
      setRecord(null);
      setLoadError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const row = await getFactCheckById(factCheckIdParam);
        if (cancelled) return;
        if (!row) {
          setLoadError('That result could not be found.');
          setRecord(null);
        } else {
          setRecord(factCheckRowToRecordDetailParam(row as FactCheckRow));
          setLoadError(null);
        }
      } catch {
        if (!cancelled) {
          setLoadError('Could not load this result.');
          setRecord(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [recordParam, factCheckIdParam]);

  const [imageError, setImageError] = useState(false);
  const [fullScreenVisible, setFullScreenVisible] = useState(false);

  if (loading) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header title="Content overview" showBack onBack={() => navigation.goBack()} />
        <View style={[styles.empty, { paddingTop: spacing.xl }]}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={{ color: colors.textSecondary, marginTop: spacing.base, fontFamily: fontFamily.body }}>
            Loading result…
          </Text>
        </View>
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header title="Content overview" showBack onBack={() => navigation.goBack()} />
        <View style={styles.empty}>
          <Text style={{ color: colors.textSecondary, fontFamily: fontFamily.body, textAlign: 'center' }}>{loadError}</Text>
        </View>
      </View>
    );
  }

  if (!record) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header title="Content overview" showBack onBack={() => navigation.goBack()} />
        <View style={styles.empty}>
          <Text style={{ color: colors.textSecondary }}>No record selected.</Text>
        </View>
      </View>
    );
  }

  const tri = record.result as DetectionResult;
  const triBinary = coerceUncertainToBinary(tri);
  const resultColor = triBinary === 'authentic' ? colors.success : colors.error;
  const resultLabel = detectionResultDisplayLabel(tri);
  const sourceBadge = record.detectionSource ? detectionSourceDisplayLabel(record.detectionSource) : null;

  const reasoningList = (record.reasoning ?? []).map((x) => String(x).trim()).filter(Boolean);
  const artifactsList = (record.detectedArtifacts ?? []).map((x) => String(x).trim()).filter(Boolean);
  const aiSummary = record.aiSummary?.trim();
  const recommendationTrimmed = record.recommendation?.trim();
  const explanationTrimmed = record.explanation?.trim();
  const hasStructuredInsight =
    Boolean(aiSummary) ||
    reasoningList.length > 0 ||
    artifactsList.length > 0 ||
    Boolean(recommendationTrimmed);
  const showFallbackOnly = !hasStructuredInsight && !explanationTrimmed;

  const uncertainLead =
    tri === 'uncertain' ? 'Result uncertain — this media requires manual review.' : null;

  const whyShareText = (() => {
    const parts: string[] = [];
    if (uncertainLead) parts.push(uncertainLead, '');
    if (aiSummary) parts.push(aiSummary, '');
    if (reasoningList.length) {
      parts.push('Reasoning:');
      reasoningList.forEach((r) => parts.push(`• ${r}`));
      parts.push('');
    }
    if (artifactsList.length) {
      parts.push('Detected indicators:');
      artifactsList.forEach((r) => parts.push(`• ${r}`));
      parts.push('');
    }
    if (recommendationTrimmed) {
      parts.push('Recommendation:', recommendationTrimmed, '');
    }
    if (explanationTrimmed && (!hasStructuredInsight || explanationTrimmed !== aiSummary)) {
      parts.push(explanationTrimmed, '');
    }
    if (showFallbackOnly) parts.push(NO_EXPLANATION);
    return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  })();

  const fullDetailsMessage = [
    `Delulu – Content detection result`,
    ``,
    `Result: ${resultLabel}`,
    ...(sourceBadge ? [`Source: ${sourceBadge}`] : []),
    ...(typeof record.confidence === 'number' ? [`Confidence: ${Math.round(record.confidence)}%`] : []),
    `Title: ${record.title}`,
    `Date & time: ${record.date} · ${record.time}`,
    `Content type: ${record.type === 'video' ? 'Video' : 'Image'}`,
    ...(typeof record.processingTimeSeconds === 'number' && record.type === 'video'
      ? [`Processing time: ${record.processingTimeSeconds.toFixed(2)} s`]
      : []),
    ``,
    `Why this result:`,
    whyShareText,
    ``,
    `Details:`,
    `· Record ID: ${record.id}`,
    ...(sourceBadge ? [`· Detection source: ${sourceBadge}`] : []),
    APP_WATERMARK_LINE,
  ].join('\n');

  const handleShare = async () => {
    try {
      let localImageUri: string | undefined;
      if (!imageError && record.imageUrl) {
        try {
          const filename = `delulu-share-${record.id}.jpg`;
          localImageUri = FileSystem.cacheDirectory + filename;
          await FileSystem.downloadAsync(record.imageUrl, localImageUri);
        } catch {
          // share text only if download fails
        }
      }
      await RNShare.share({
        message: fullDetailsMessage,
        title: 'Delulu – Content detection result',
        ...(localImageUri && { url: localImageUri }),
      });
    } catch (e) {
      if ((e as { message?: string })?.message !== 'User did not share') {
        showConfirm({ title: 'Share failed', message: 'Could not open share dialog.', buttons: [{ text: 'OK' }] });
      }
    }
  };

  const handleDownload = async () => {
    if (imageError) {
      showConfirm({ title: 'Download', message: 'No media available to download.', buttons: [{ text: 'OK' }] });
      return;
    }
    try {
      const MediaLibrary = await import('expo-media-library');
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        showConfirm({ title: 'Permission needed', message: 'Allow photo library access to save the file.', buttons: [{ text: 'OK' }] });
        return;
      }
      const ext = record.type === 'video' ? 'mp4' : 'jpg';
      const filename = `delulu-${record.id}.${ext}`;
      const localUri = FileSystem.cacheDirectory + filename;
      await FileSystem.downloadAsync(record.imageUrl, localUri);
      await MediaLibrary.saveToLibraryAsync(localUri);
      showConfirm({
        title: 'Saved',
        message: record.type === 'video' ? 'Video saved to your photo library.' : 'Image saved to your photo library.',
        buttons: [{ text: 'OK' }],
      });
    } catch (e) {
      showConfirm({
        title: 'Download failed',
        message:
          record.type === 'video' && record.imageUrl.startsWith('file')
            ? 'Could not export this video file. Native file paths may require sharing from Files instead.'
            : 'Could not save media. Please try again.',
        buttons: [{ text: 'OK' }],
      });
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header title="Content overview" showBack onBack={() => navigation.goBack()} />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.base + 70 + spacing.xxl }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heroWrap}>
          {!imageError ? (
            record.type === 'video' ? (
              <ExpoVideoEmbed
                uri={record.imageUrl}
                style={styles.heroImage}
                contentFit="contain"
                nativeControls
                onPlaybackError={() => setImageError(true)}
              />
            ) : (
              <Pressable onPress={() => setFullScreenVisible(true)} style={styles.heroImagePressable}>
                <Image
                  source={{ uri: record.imageUrl }}
                  style={styles.heroImage}
                  resizeMode="cover"
                  onError={() => setImageError(true)}
                />
              </Pressable>
            )
          ) : (
            <View style={[styles.heroPlaceholder, { backgroundColor: colors.border + '60' }]}>
              <Ionicons name={record.type === 'video' ? 'videocam' : 'image'} size={64} color={colors.textTertiary} />
            </View>
          )}
          <View style={[styles.resultBadge, { backgroundColor: resultColor }]}>
            <Ionicons
              name={
                triBinary === 'authentic' ? 'shield-checkmark' : 'warning'
              }
              size={20}
              color="#fff"
            />
            <Text style={[styles.resultBadgeText, { color: '#fff', fontFamily: fontFamily.body, fontSize: fontSize.sm, fontWeight: fontWeight.semibold }]}>
              {resultLabel}
            </Text>
          </View>
        </View>

        <Text style={[styles.title, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.xl, fontWeight: fontWeight.bold }]}>
          {record.title}
        </Text>
        <Text style={[styles.meta, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
          {record.date} · {record.time} · {record.type === 'video' ? 'Video' : 'Image'}
          {typeof record.confidence === 'number' ? ` · ${Math.round(record.confidence)}% confidence` : ''}
          {typeof record.frameCount === 'number' && record.type === 'video'
            ? ` · ${record.frameCount} frames`
            : ''}
          {typeof record.processingTimeSeconds === 'number' && record.type === 'video'
            ? ` · ${record.processingTimeSeconds.toFixed(1)}s`
            : ''}
        </Text>
        {sourceBadge ? (
          <View style={[styles.sourceChip, { backgroundColor: colors.primary + '18' }]}>
            <Text style={{ color: colors.primary, fontFamily: fontFamily.body, fontSize: fontSize.xs, fontWeight: fontWeight.medium }}>
              {sourceBadge}
            </Text>
          </View>
        ) : null}

        <Text style={[styles.sectionTitle, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.md, fontWeight: fontWeight.semibold }]}>
          Why this result
        </Text>
        <Card variant="outlined" padding="base" style={styles.card}>
          {uncertainLead ? (
            <Text
              style={[
                styles.body,
                {
                  color: colors.text,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.sm,
                  fontWeight: fontWeight.semibold,
                  lineHeight: 22,
                  marginBottom: spacing.sm,
                },
              ]}
            >
              {uncertainLead}
            </Text>
          ) : null}
          {aiSummary ? (
            <Text
              style={[
                styles.body,
                {
                  color: colors.textSecondary,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.sm,
                  lineHeight: 22,
                  marginBottom: reasoningList.length > 0 || artifactsList.length > 0 ? spacing.md : 0,
                },
              ]}
            >
              {aiSummary}
            </Text>
          ) : null}
          {reasoningList.length > 0
            ? reasoningList.map((line, idx) => (
                <View key={`r-${idx}-${line.slice(0, 48)}`} style={styles.bulletRow}>
                  <Text style={[styles.bullet, { color: colors.primary }]}>•</Text>
                  <Text
                    style={[
                      styles.bulletText,
                      { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm, lineHeight: 22 },
                    ]}
                  >
                    {line}
                  </Text>
                </View>
              ))
            : null}
          {artifactsList.length > 0 ? (
            <>
              <Text
                style={[
                  styles.subsectionTitle,
                  {
                    color: colors.text,
                    fontFamily: fontFamily.body,
                    fontSize: fontSize.sm,
                    fontWeight: fontWeight.semibold,
                    marginTop: spacing.md,
                    marginBottom: spacing.xs,
                  },
                ]}
              >
                Detected indicators
              </Text>
              {artifactsList.map((line) => (
                <View key={`a-${line}`} style={styles.bulletRow}>
                  <Text style={[styles.bullet, { color: colors.error }]}>•</Text>
                  <Text
                    style={[
                      styles.bulletText,
                      { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm, lineHeight: 22 },
                    ]}
                  >
                    {line}
                  </Text>
                </View>
              ))}
            </>
          ) : null}
          {recommendationTrimmed ? (
            <>
              <Text
                style={[
                  styles.subsectionTitle,
                  {
                    color: colors.text,
                    fontFamily: fontFamily.body,
                    fontSize: fontSize.sm,
                    fontWeight: fontWeight.semibold,
                    marginTop: spacing.md,
                    marginBottom: spacing.xs,
                  },
                ]}
              >
                Recommendation
              </Text>
              <Text
                style={[
                  styles.body,
                  {
                    color: colors.textSecondary,
                    fontFamily: fontFamily.body,
                    fontSize: fontSize.sm,
                    lineHeight: 22,
                  },
                ]}
              >
                {recommendationTrimmed}
              </Text>
            </>
          ) : null}
          {explanationTrimmed && !hasStructuredInsight ? (
            <Text
              style={[
                styles.body,
                {
                  color: colors.textSecondary,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.sm,
                  lineHeight: 22,
                  marginTop: 0,
                },
              ]}
            >
              {explanationTrimmed}
            </Text>
          ) : null}
          {showFallbackOnly ? (
            <Text style={[styles.body, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm, lineHeight: 22 }]}>
              {NO_EXPLANATION}
            </Text>
          ) : null}
        </Card>

        <Text style={[styles.sectionTitle, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.md, fontWeight: fontWeight.semibold }]}>
          All details
        </Text>
        <Card variant="outlined" padding="base" style={styles.card}>
          <View style={[styles.detailRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.detailLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Result</Text>
            <Text style={[styles.detailValue, { color: resultColor, fontFamily: fontFamily.body, fontSize: fontSize.sm, fontWeight: fontWeight.semibold }]}>{resultLabel}</Text>
          </View>
          <View style={[styles.detailRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.detailLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Content type</Text>
            <Text style={[styles.detailValue, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>{record.type === 'video' ? 'Video' : 'Image'}</Text>
          </View>
          <View style={[styles.detailRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.detailLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Date & time</Text>
            <Text style={[styles.detailValue, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>{record.date}, {record.time}</Text>
          </View>
          {typeof record.frameCount === 'number' ? (
            <View style={[styles.detailRow, { borderBottomColor: colors.border }]}>
              <Text style={[styles.detailLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
                Frames processed
              </Text>
              <Text style={[styles.detailValue, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
                {record.frameCount}
              </Text>
            </View>
          ) : null}
          {typeof record.processingTimeSeconds === 'number' ? (
            <View style={[styles.detailRow, { borderBottomColor: colors.border }]}>
              <Text style={[styles.detailLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
                Processing time
              </Text>
              <Text style={[styles.detailValue, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
                {record.processingTimeSeconds.toFixed(2)} s
              </Text>
            </View>
          ) : null}
          <View style={[styles.detailRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.detailLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>Record ID</Text>
            <Text style={[styles.detailValue, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]} numberOfLines={1}>{record.id}</Text>
          </View>
          {sourceBadge ? (
            <View style={styles.detailRow}>
              <Text style={[styles.detailLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
                Detection source
              </Text>
              <Text style={[styles.detailValue, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
                {sourceBadge}
              </Text>
            </View>
          ) : null}
        </Card>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.base, backgroundColor: colors.background, borderTopColor: colors.border }]}>
        <View style={styles.actionRow}>
          <Pressable
            onPress={handleShare}
            style={({ pressed }) => [styles.actionBtn, { backgroundColor: colors.primary + '18', borderColor: colors.primary }, pressed && styles.actionBtnPressed]}
          >
            <Ionicons name="share-social" size={22} color={colors.primary} />
            <Text style={[styles.actionBtnLabel, { color: colors.primary, fontFamily: fontFamily.body, fontSize: fontSize.sm, fontWeight: fontWeight.semibold }]}>
              Share
            </Text>
          </Pressable>
          <Pressable
            onPress={handleDownload}
            style={({ pressed }) => [styles.actionBtn, { backgroundColor: colors.success + '18', borderColor: colors.success }, pressed && styles.actionBtnPressed]}
          >
            <Ionicons name="download-outline" size={22} color={colors.success} />
            <Text style={[styles.actionBtnLabel, { color: colors.success, fontFamily: fontFamily.body, fontSize: fontSize.sm, fontWeight: fontWeight.semibold }]}>
              Download
            </Text>
          </Pressable>
        </View>
      </View>

      <FullScreenImageViewer
        visible={fullScreenVisible && record.type !== 'video'}
        imageUri={!imageError && record.type !== 'video' ? record.imageUrl : null}
        onClose={() => setFullScreenVisible(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  heroImagePressable: { width: '100%' },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  scroll: { paddingHorizontal: spacing.base },
  heroWrap: { position: 'relative', borderRadius: 16, overflow: 'hidden', marginBottom: spacing.base },
  heroImage: { width: '100%', height: 220 },
  heroPlaceholder: { width: '100%', height: 220, alignItems: 'center', justifyContent: 'center' },
  resultBadge: {
    position: 'absolute',
    top: spacing.base,
    right: spacing.base,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 12,
    gap: 6,
  },
  resultBadgeText: {},
  title: { marginBottom: spacing.xs },
  meta: { marginBottom: spacing.sm },
  sourceChip: {
    alignSelf: 'flex-start',
    marginBottom: spacing.lg,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: 8,
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.base,
    borderTopWidth: 1,
  },
  actionRow: { flexDirection: 'row', gap: spacing.md },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.base,
    borderRadius: 12,
    borderWidth: 1.5,
    gap: spacing.sm,
  },
  actionBtnPressed: { opacity: 0.85 },
  actionBtnLabel: {},
  sectionTitle: { marginBottom: spacing.sm },
  card: { marginBottom: spacing.lg },
  body: {},
  subsectionTitle: {},
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: spacing.xs, gap: spacing.sm },
  bullet: { fontSize: fontSize.sm, lineHeight: 22, marginTop: 1 },
  bulletText: { flex: 1 },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
  },
  detailLabel: {},
  detailValue: { flex: 1, textAlign: 'right', marginLeft: spacing.md },
});
