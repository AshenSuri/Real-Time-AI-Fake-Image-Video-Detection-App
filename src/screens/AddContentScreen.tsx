/**
 * AddContentScreen: fact-check history above, input at bottom. Rows open check details.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Image,
  Keyboard,
  TouchableWithoutFeedback,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { ExpoVideoEmbed } from '../components/ExpoVideoEmbed';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from 'expo-clipboard';
import { Header } from '../components/Header';
import { Card } from '../components/Card';
import { useTheme } from '../context/ThemeContext';
import { useConfirmModal } from '../context/ConfirmModalContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainStackParamList, RecordDetailParam } from '../navigation/MainStack';
import { coerceUncertainToBinary, detectionResultDisplayLabel } from '../detection/classificationUtils';
import { useAppStore } from '../context/AppStoreContext';
import { resolveImageUriForClassification } from '../utils/resolveImageUriForClassification';
import {
  pickMedia,
  pickVideo,
  processImageFactCheck,
  runVideoFactCheckPipeline,
  getFactCheckHistory,
  deleteFactCheck,
  clearFactCheckHistory,
  initializeDatabase,
} from '../services/factCheckService';
import { factCheckRowToRecordDetailParam } from '../utils/factCheckMappers';
import { friendlyHistoryDbError } from '../utils/friendlyHistoryDbError';
import { friendlyVideoAnalysisError } from '../utils/mapVideoAnalysisError';
import { getResolvedApiBaseUrl } from '../config/apiBaseUrl';

const COMPOSER_MAX_WIDTH = 560;
import { checkApiHealth } from '../services/aiDetectionApi';
import { importVideoToLocalStorage, userMessageForVideoImportReason } from '../services/videoImportService';

export function AddContentScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'AddContent'>>();
  const { width: layoutWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { theme, isDark } = useTheme();
  const { showConfirm } = useConfirmModal();
  const { colors, fontFamily } = theme;
  const { classifyImage, classifyImageForVideoFrames, detection } = useAppStore();
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [history, setHistory] = useState<RecordDetailParam[]>([]);
  const [keyboardLayoutKey, setKeyboardLayoutKey] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<{ uri: string; mediaType: 'image' | 'video' } | null>(
    null,
  );
  /** Video pipeline UI: `import` = copying picker clip into app `videos/`; then frame pipeline stages. */
  const [videoProgress, setVideoProgress] = useState<{
    stage: 'import' | 'extract' | 'process' | 'finalize';
    current: number;
    total: number;
  } | null>(null);
  const videoAbortRef = useRef<AbortController | null>(null);

  const apiConfigured = Boolean(getResolvedApiBaseUrl());
  /** When Delulu is active: idle = before first check; checking / ok / fail from `/api/health`. */
  const [cloudHealth, setCloudHealth] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle');

  const blockingBusy = analysisBusy || loading;

  const deluluReady = detection.status === 'active';
  const deluluStarting = detection.status === 'initializing';

  const showFactCheckCloudGate =
    apiConfigured &&
    (!deluluReady || deluluStarting || (deluluReady && cloudHealth !== 'ok'));

  useEffect(() => {
    if (!apiConfigured || !deluluReady) {
      setCloudHealth('idle');
      return;
    }
    let cancelled = false;
    setCloudHealth('checking');
    void checkApiHealth(10_000).then((h) => {
      if (!cancelled) setCloudHealth(h?.ok ? 'ok' : 'fail');
    });
    return () => {
      cancelled = true;
    };
  }, [apiConfigured, deluluReady]);

  useFocusEffect(
    useCallback(() => {
      if (!apiConfigured || !deluluReady) return undefined;
      let cancelled = false;
      setCloudHealth('checking');
      void checkApiHealth(10_000).then((h) => {
        if (!cancelled) setCloudHealth(h?.ok ? 'ok' : 'fail');
      });
      return () => {
        cancelled = true;
      };
    }, [apiConfigured, deluluReady]),
  );

  const loadHistory = useCallback(async () => {
    try {
      await initializeDatabase();
      const data = await getFactCheckHistory({ limit: 500 });
      setHistory(data.map(factCheckRowToRecordDetailParam));
    } catch (e) {
      if (__DEV__) {
        console.warn('[AddContent] load fact check history failed', e);
      }
      setHistory([]);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadHistory();
    }, [loadHistory]),
  );

  const handleDeleteOne = useCallback(
    (id: string) => {
      const n = Number(id);
      if (!Number.isFinite(n) || n < 1) return;
      showConfirm({
        title: 'Delete this item?',
        message: 'The saved file and result will be removed from this device.',
        buttons: [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: async () => {
              try {
                await deleteFactCheck(n);
                await loadHistory();
              } catch (e) {
                const msg = friendlyHistoryDbError(e);
                showConfirm({ title: 'Error', message: msg, buttons: [{ text: 'OK' }] });
              }
            },
          },
        ],
      });
    },
    [showConfirm, loadHistory],
  );

  const handleClearAll = useCallback(() => {
    if (history.length === 0) return;
    showConfirm({
      title: 'Clear all history?',
      message: 'This removes every saved fact check and deletes stored media files from this device.',
      buttons: [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear all',
          style: 'destructive',
          onPress: async () => {
            try {
              await clearFactCheckHistory();
              await loadHistory();
            } catch (e) {
              const msg = friendlyHistoryDbError(e);
              showConfirm({ title: 'Error', message: msg, buttons: [{ text: 'OK' }] });
            }
          },
        },
      ],
    });
  }, [history.length, showConfirm, loadHistory]);

  const footerBottomPadding = keyboardVisible ? 0 : insets.bottom + spacing.base;
  /** Responsive pinned composer height (matches shell padding + row). */
  const isCompactComposer = layoutWidth < 400;
  const shellPadV = isCompactComposer ? 10 : 12;
  const shellPadH = isCompactComposer ? 8 : 12;
  const mediaBtnSize = isCompactComposer ? 44 : 48;
  const rowMinHeight = Math.max(52, mediaBtnSize + 4);
  const composerBlockHeight = spacing.base + shellPadV * 2 + rowMinHeight + spacing.base;
  const footerHeight = composerBlockHeight + footerBottomPadding;
  const composerOuterMaxWidth = Math.min(layoutWidth - spacing.base * 2, COMPOSER_MAX_WIDTH);
  const trailingActionSize = isCompactComposer ? 36 : 40;
  const iconSizeMedia = isCompactComposer ? 21 : 23;
  const iconSizeTrailing = isCompactComposer ? 17 : 18;

  const handleAttachMedia = async () => {
    if (blockingBusy) return;
    try {
      const picked = await pickMedia();
      if (picked.canceled) return;

      setPreviewMedia({ uri: picked.asset.uri, mediaType: 'image' });
      setAnalysisBusy(true);
      try {
        await processImageFactCheck({
          sourceUri: picked.asset.uri,
          classifyImage,
          sourceType: 'gallery',
        });
        await loadHistory();
      } catch (err) {
        const anyErr = err as { code?: string; message?: string };
        if (anyErr?.code === 'PERMISSION_DENIED') {
          showConfirm({
            title: 'Permission needed',
            message: 'Allow photo library access to choose photos.',
            buttons: [{ text: 'OK' }],
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Classification failed.';
        showConfirm({
          title: 'Analysis failed',
          message: `${msg}\n\nFor API issues: check EXPO_PUBLIC_API_BASE_URL or use a dev build for TFLite fallback.`,
          buttons: [{ text: 'OK' }],
        });
      } finally {
        setAnalysisBusy(false);
        setPreviewMedia(null);
      }
    } catch (e) {
      const anyErr = e as { code?: string };
      if (anyErr?.code === 'PERMISSION_DENIED') {
        showConfirm({
          title: 'Permission needed',
          message: 'Allow photo library access to choose photos.',
          buttons: [{ text: 'OK' }],
        });
        return;
      }
      const msg = e instanceof Error ? e.message : 'Could not open picker.';
      showConfirm({ title: 'Error', message: msg, buttons: [{ text: 'OK' }] });
      setPreviewMedia(null);
    }
  };

  const handleUploadVideo = async () => {
    if (blockingBusy) return;
    try {
      const picked = await pickVideo();
      if (picked.canceled) return;

      setAnalysisBusy(true);
      setVideoProgress({ stage: 'import', current: 0, total: 1 });
      try {
        const imp = await importVideoToLocalStorage(picked.asset);
        if (!imp.success) {
          showConfirm({
            title: 'Video',
            message: userMessageForVideoImportReason(imp.reason),
            buttons: [{ text: 'OK' }],
          });
          return;
        }

        setPreviewMedia({ uri: imp.localUri, mediaType: 'video' });
        setVideoProgress(null);
        videoAbortRef.current = new AbortController();
        const signal = videoAbortRef.current.signal;

        const durationMs =
          typeof imp.duration === 'number' && imp.duration > 0
            ? imp.duration
            : typeof picked.asset.duration === 'number' && picked.asset.duration > 0
              ? picked.asset.duration
              : 30_000;

        const out = await runVideoFactCheckPipeline({
          sourceUri: imp.localUri,
          durationMs,
          classifyImage,
          classifyFrame: classifyImageForVideoFrames,
          pickerAsset: null,
          mediaNameOverride: imp.filename,
          signal,
          onVideoProgress: (ev) => {
            setVideoProgress(ev);
          },
        });
        await loadHistory();

        let note = '';
        const aq = out.combined.analysisQuality as
          | {
              reliabilityScore?: number;
              timelineCoveragePercent?: number;
              lowFrameReliability?: boolean;
              framesProcessed?: number;
              framesRequiredMinimum?: number;
              plannedFrames?: number;
              timeoutOccurred?: boolean;
            }
          | undefined;
        if (aq?.timeoutOccurred ?? out.fast.timedOut) {
          note += `\n\nSampling time limit reached before every planned frame ran; verdict uses frames completed (${out.combined.frameCount}/${aq?.plannedFrames ?? out.fast.plannedFrames ?? out.combined.frameCount}).`;
        }
        if (out.fast.cancelled) note += '\n\nCancelled — result based on frames completed before cancel.';
        note += `\n\nAnalyzed ${out.combined.frameCount} frames across the video timeline (~${aq?.timelineCoveragePercent ?? '?'}% span coverage).`;
        note += `\nReliability score: ${aq?.reliabilityScore ?? '—'}/100.`;
        if (aq?.lowFrameReliability) {
          note += `\n\nThis result may be less reliable — fewer than ${aq?.framesRequiredMinimum ?? 6} usable classifications were collected. Try again with a shorter clip or stable connection.`;
        }

        showConfirm({
          title: 'Video fact check',
          message: `${out.combined.predictionLabel}\nConfidence: ~${Math.round(out.combined.confidence)}%\nFrames processed: ${out.combined.frameCount}\nTime: ${out.fast.processingTimeSec.toFixed(1)}s${note}`,
          buttons: [{ text: 'OK' }],
        });
      } catch (err) {
        const anyErr = err as { code?: string; message?: string };
        if (anyErr?.code === 'PERMISSION_DENIED') {
          showConfirm({
            title: 'Permission needed',
            message: 'Allow photo library access to choose videos.',
            buttons: [{ text: 'OK' }],
          });
          return;
        }
        const friendly = friendlyVideoAnalysisError(err, {
          hasApiBaseUrl: !!getResolvedApiBaseUrl(),
        });
        showConfirm({
          title: friendly.title,
          message: friendly.message,
          buttons: [{ text: 'OK' }],
        });
      } finally {
        setAnalysisBusy(false);
        setVideoProgress(null);
        videoAbortRef.current = null;
        setPreviewMedia(null);
      }
    } catch (e) {
      const anyErr = e as { code?: string };
      if (anyErr?.code === 'PERMISSION_DENIED') {
        showConfirm({
          title: 'Permission needed',
          message: 'Allow photo library access to choose videos.',
          buttons: [{ text: 'OK' }],
        });
        return;
      }
      const msg = e instanceof Error ? e.message : 'Could not open picker.';
      showConfirm({ title: 'Error', message: msg, buttons: [{ text: 'OK' }] });
      setPreviewMedia(null);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text && text.trim()) {
        setUrl((prev) => (prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${text.trim()}` : text.trim()));
      } else {
        showConfirm({ title: 'Nothing to paste', message: 'Clipboard is empty or has no text.', buttons: [{ text: 'OK' }] });
      }
    } catch {
      showConfirm({ title: 'Paste failed', message: 'Could not read from clipboard.', buttons: [{ text: 'OK' }] });
    }
  };

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardVisible(true);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardVisible(false);
      setKeyboardLayoutKey((k) => k + 1);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const resetFooterLayout = () => {
    setKeyboardLayoutKey((k) => k + 1);
  };

  const handleEnterUrl = async () => {
    if (blockingBusy) return;
    const trimmed = url.trim();
    if (!trimmed) {
      showConfirm({ title: 'Enter URL', message: 'Please enter an image URL (direct link to JPEG/PNG/WebP).', buttons: [{ text: 'OK' }] });
      return;
    }
    setLoading(true);
    setAnalysisBusy(true);
    try {
      let localUri: string;
      try {
        localUri = await resolveImageUriForClassification(trimmed);
      } catch {
        showConfirm({
          title: 'Could not fetch image',
          message: 'Check the URL opens in a browser, use HTTPS where possible, or save the file and attach from the gallery.',
          buttons: [{ text: 'OK' }],
        });
        return;
      }

      const titleShort = trimmed.length > 40 ? trimmed.slice(0, 37) + '…' : trimmed;
      try {
        await processImageFactCheck({
          sourceUri: localUri,
          classifyImage,
          sourceType: 'url',
          mediaNameOverride: titleShort,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Classification failed.';
        showConfirm({
          title: 'Analysis failed',
          message: `${msg}\n\nEnsure EXPO_PUBLIC_API_BASE_URL points at your backend, or use a dev build with TFLite fallback.`,
          buttons: [{ text: 'OK' }],
        });
        return;
      }

      await loadHistory();
      setUrl('');
    } finally {
      setLoading(false);
      setAnalysisBusy(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header title="Fact Checking" showBack onBack={() => navigation.goBack()} />

      {previewMedia ? (
        <Card
          variant="outlined"
          padding="base"
          style={{ ...styles.previewCard, marginHorizontal: spacing.base }}
        >
          <Text
            style={{
              marginBottom: spacing.sm,
              color: colors.textSecondary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.xs,
              fontWeight: fontWeight.medium,
            }}
          >
            {previewMedia.mediaType === 'video' ? 'Video preview' : 'Image preview · analyzing…'}
          </Text>
          {previewMedia.mediaType === 'video' ? (
            <ExpoVideoEmbed
              uri={previewMedia.uri}
              style={styles.previewVideo}
              contentFit="contain"
              nativeControls={false}
              shouldPlay={false}
              muted
            />
          ) : (
            <Image source={{ uri: previewMedia.uri }} style={styles.previewImage} resizeMode="cover" />
          )}
        </Card>
      ) : null}

      {(analysisBusy || loading) && (
        <View style={[styles.analysisOverlay, { backgroundColor: colors.overlay ?? 'rgba(0,0,0,0.35)' }]}>
          <View style={[styles.analysisCard, { backgroundColor: colors.surface }]}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text
              style={{
                marginTop: spacing.md,
                color: colors.text,
                fontFamily: fontFamily.body,
                fontSize: fontSize.sm,
                textAlign: 'center',
              }}
            >
              {loading && !analysisBusy
                ? 'Fetching image…'
                : videoProgress?.stage === 'import'
                  ? 'Copying clip to local folder…'
                  : videoProgress?.stage === 'extract'
                  ? `Extracting frames… (${videoProgress.current}/${videoProgress.total})`
                  : videoProgress?.stage === 'process'
                    ? `Processing frame ${videoProgress.current}/${videoProgress.total}…`
                    : videoProgress?.stage === 'finalize'
                      ? 'Finalizing result…'
                      : previewMedia?.mediaType === 'video'
                        ? 'Preparing video…'
                        : 'Running detection (cloud-first, may take up to a few minutes)…'}
            </Text>
            {analysisBusy && previewMedia?.mediaType === 'video' ? (
              <Pressable
                onPress={() => videoAbortRef.current?.abort()}
                style={({ pressed }) => [
                  styles.cancelBusyBtn,
                  { borderColor: colors.border },
                  pressed && { opacity: 0.85 },
                ]}
                accessibilityLabel="Cancel video processing"
              >
                <Text
                  style={{
                    color: colors.error,
                    fontFamily: fontFamily.body,
                    fontSize: fontSize.sm,
                    fontWeight: fontWeight.semibold,
                  }}
                >
                  Cancel
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      )}

      <KeyboardAvoidingView
        key={keyboardLayoutKey}
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'padding'}
        keyboardVerticalOffset={insets.top + 56}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View style={styles.flex}>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[styles.scrollContent, { paddingBottom: footerHeight + spacing.lg }]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="on-drag"
          >
            <Pressable onPress={Keyboard.dismiss} style={styles.scrollContentTouch}>
                <View style={styles.historySectionHeader}>
                  <Text
                    style={[
                      styles.sectionTitle,
                      { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm, fontWeight: fontWeight.medium, marginBottom: 0 },
                    ]}
                  >
                    History
                  </Text>
                  {history.length > 0 ? (
                    <Pressable onPress={handleClearAll} hitSlop={10} accessibilityLabel="Clear all fact check history">
                      <Text style={{ color: colors.error, fontFamily: fontFamily.body, fontSize: fontSize.sm, fontWeight: fontWeight.medium }}>
                        Clear all
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
                {history.length === 0 ? (
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontFamily: fontFamily.body,
                      fontSize: fontSize.sm,
                      marginBottom: spacing.md,
                    }}
                  >
                    No fact checks yet. Attach a photo/video or enter an image URL below.
                  </Text>
                ) : null}
                {history.map((record) => {
            const rb = coerceUncertainToBinary(record.result);
            const resultColor = rb === 'authentic' ? colors.success : colors.error;
            return (
              <Card key={record.id} variant="outlined" padding="base" style={styles.historyCard}>
                <View style={styles.historyRowOuter}>
                  <Pressable
                    onPress={() => navigation.navigate('RecordDetail', { record })}
                    style={({ pressed }) => [styles.historyRowMain, pressed && styles.rowPressed]}
                  >
                    <View style={styles.thumbWrap}>
                      <Image
                        source={{ uri: record.imageUrl }}
                        style={styles.thumb}
                        resizeMode="cover"
                      />
                      {record.type === 'video' && (
                        <View style={[styles.videoBadge, { backgroundColor: colors.overlay }]}>
                          <Ionicons name="play" size={12} color="#fff" />
                        </View>
                      )}
                    </View>
                    <View style={styles.historyBody}>
                      <Text style={[styles.historyTitle, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.base, fontWeight: fontWeight.semibold }]} numberOfLines={1}>
                        {record.title}
                      </Text>
                      <Text style={[styles.historyMeta, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.xs }]}>
                        {record.date} · {record.time}
                        {record.type === 'video' && typeof record.processingTimeSeconds === 'number'
                          ? ` · ${record.processingTimeSeconds.toFixed(1)}s`
                          : ''}
                      </Text>
                      <View style={styles.historyPillRow}>
                        <View style={[styles.mediaTypeBadge, { backgroundColor: colors.border + '44' }]}>
                          <Text
                            style={[styles.mediaTypeBadgeText, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: 10 }]}
                          >
                            {record.type === 'video' ? 'VIDEO' : 'IMAGE'}
                          </Text>
                        </View>
                        <View style={[styles.resultPill, { backgroundColor: resultColor + '20' }]}>
                          <Text style={[styles.resultPillText, { color: resultColor, fontFamily: fontFamily.body, fontSize: fontSize.xs }]}>
                            {detectionResultDisplayLabel(record.result)}
                            {typeof record.confidence === 'number' ? ` · ${Math.round(record.confidence)}%` : ''}
                          </Text>
                        </View>
                      </View>
                    </View>
                    <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
                  </Pressable>
                  <Pressable
                    onPress={() => handleDeleteOne(record.id)}
                    style={({ pressed }) => [styles.historyDeleteBtn, pressed && { opacity: 0.75 }]}
                    accessibilityLabel="Delete this fact check"
                  >
                    <Ionicons name="trash-outline" size={22} color={colors.error} />
                  </Pressable>
                </View>
              </Card>
            );
          })}
            <View style={styles.dismissArea} />
            </Pressable>
          </ScrollView>

          <View
              style={[
                styles.footer,
                styles.footerPinned,
                {
                  paddingBottom: footerBottomPadding,
                  backgroundColor: colors.background,
                  marginBottom: keyboardVisible ? -48 : 0,
                  paddingHorizontal: Math.max(spacing.sm, (layoutWidth - COMPOSER_MAX_WIDTH) / 2),
                },
              ]}
            >
            <View style={[styles.composerOuter, { maxWidth: COMPOSER_MAX_WIDTH, width: composerOuterMaxWidth }]}>
            <View
              style={[
                styles.composerShell,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: isDark ? `${colors.primary}55` : `${colors.primary}30`,
                  paddingVertical: shellPadV,
                  paddingHorizontal: shellPadH,
                  ...Platform.select({
                    ios: {
                      shadowColor: isDark ? colors.primary : '#000',
                      shadowOffset: { width: 0, height: 6 },
                      shadowOpacity: isDark ? 0.35 : 0.12,
                      shadowRadius: 14,
                    },
                    android: {
                      elevation: 6,
                      shadowColor: colors.primary,
                    },
                    default: {
                      shadowColor: '#000',
                      shadowOffset: { width: 0, height: 4 },
                      shadowOpacity: 0.14,
                      shadowRadius: 12,
                    },
                  }),
                },
              ]}
            >
              <View style={[styles.inputRow, { gap: isCompactComposer ? 8 : 10, minHeight: rowMinHeight }]}>
                <View
                  style={[
                    styles.composerMediaCluster,
                    {
                      backgroundColor: isDark ? `${colors.primary}14` : `${colors.primary}10`,
                      borderColor: isDark ? `${colors.primary}38` : `${colors.primary}22`,
                    },
                  ]}
                >
                  <Pressable
                    onPress={handleAttachMedia}
                    disabled={blockingBusy}
                    style={({ pressed }) => [
                      styles.composerMediaHit,
                      {
                        width: mediaBtnSize,
                        height: mediaBtnSize,
                        borderRadius: mediaBtnSize / 2,
                        backgroundColor: pressed ? `${colors.primary}28` : 'transparent',
                      },
                      blockingBusy && styles.composerDisabled,
                    ]}
                    accessibilityLabel="Attach image"
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="image-outline"
                      size={iconSizeMedia}
                      color={blockingBusy ? colors.textTertiary : colors.primaryMuted}
                    />
                  </Pressable>
                  <View
                    style={[
                      styles.composerClusterDivider,
                      { backgroundColor: isDark ? `${colors.primary}40` : `${colors.primary}28` },
                    ]}
                  />
                  <Pressable
                    onPress={handleUploadVideo}
                    disabled={blockingBusy}
                    style={({ pressed }) => [
                      styles.composerMediaHit,
                      {
                        width: mediaBtnSize,
                        height: mediaBtnSize,
                        borderRadius: mediaBtnSize / 2,
                        backgroundColor: pressed ? `${colors.primary}28` : 'transparent',
                      },
                      blockingBusy && styles.composerDisabled,
                    ]}
                    accessibilityLabel="Upload video"
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="videocam-outline"
                      size={iconSizeMedia}
                      color={blockingBusy ? colors.textTertiary : colors.primaryMuted}
                    />
                  </Pressable>
                </View>
                <View
                  pointerEvents="box-none"
                  style={[
                    styles.inputWrap,
                    {
                      minHeight: rowMinHeight - 4,
                      borderColor: isDark ? `${colors.border}aa` : colors.border,
                      backgroundColor: isDark ? colors.backgroundSecondary : colors.background,
                    },
                  ]}
                >
                  <TextInput
                    value={url}
                    onChangeText={setUrl}
                    editable={!blockingBusy}
                    placeholder="Paste or type image URL…"
                    placeholderTextColor={colors.textTertiary}
                    style={[
                      styles.input,
                      {
                        color: colors.text,
                        fontFamily: fontFamily.body,
                        fontSize: isCompactComposer ? fontSize.sm : fontSize.base,
                      },
                    ]}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    onBlur={resetFooterLayout}
                  />
                  <View style={styles.inputTrailingActions}>
                  <Pressable
                    onPress={handlePaste}
                    disabled={blockingBusy}
                    style={({ pressed }) => [
                      styles.iconBtnInInput,
                      {
                        width: trailingActionSize,
                        height: trailingActionSize,
                        borderRadius: trailingActionSize / 2,
                        backgroundColor: `${colors.primary}16`,
                      },
                      pressed && styles.composerBtnPressed,
                      blockingBusy && styles.composerDisabled,
                    ]}
                    accessibilityLabel="Paste from clipboard"
                    accessibilityRole="button"
                  >
                    <Ionicons
                      name="clipboard-outline"
                      size={iconSizeTrailing}
                      color={blockingBusy ? colors.textTertiary : colors.primaryMuted}
                    />
                  </Pressable>
                  <Pressable
                    onPress={handleEnterUrl}
                    disabled={blockingBusy}
                    style={({ pressed }) => [
                      styles.sendBtn,
                      {
                        width: trailingActionSize,
                        height: trailingActionSize,
                        borderRadius: trailingActionSize / 2,
                        backgroundColor: colors.primary,
                      },
                      pressed && styles.composerBtnPressed,
                      blockingBusy && styles.composerDisabled,
                    ]}
                    accessibilityLabel="Analyze image from URL"
                    accessibilityRole="button"
                  >
                    <Ionicons name="arrow-forward" size={iconSizeTrailing} color={colors.textInverse} />
                  </Pressable>
                  </View>
                </View>
              </View>
            </View>
            </View>
          </View>
        </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>

      {showFactCheckCloudGate ? (
        <View
          style={styles.factCheckGateRoot}
          pointerEvents="auto"
          accessibilityViewIsModal
        >
          <View style={styles.factCheckGateBackdrop} />
          <Pressable
            onPress={() => navigation.goBack()}
            style={({ pressed }) => [
              styles.factCheckGateBackRow,
              { top: insets.top + 6 },
              pressed && { opacity: 0.85 },
            ]}
            hitSlop={12}
            accessibilityLabel="Go back"
          >
            <Ionicons name="chevron-back" size={22} color="#fafafa" />
            <Text style={[styles.factCheckGateBackText, { fontFamily: fontFamily.body }]}>Back</Text>
          </Pressable>
          <View style={styles.factCheckGateCard}>
            {!deluluReady && !deluluStarting ? (
              <>
                <View style={styles.factCheckGateTitleRow}>
                  <Text style={[styles.factCheckGateTitleSans, { fontFamily: fontFamily.body }]}>Start </Text>
                  <Text style={styles.factCheckGateDelulu}>Delulu</Text>
                  <Text style={[styles.factCheckGateTitleSans, { fontFamily: fontFamily.body }]}> first</Text>
                </View>
                <Text style={[styles.factCheckGateBody, { fontFamily: fontFamily.body }]}>
                  Fact checking uses your AI backend. Open the Dashboard, start live detection, then return here.
                </Text>
              </>
            ) : null}
            {deluluStarting ? (
              <>
                <View style={styles.factCheckGateTitleRow}>
                  <Text style={styles.factCheckGateDelulu}>Delulu</Text>
                  <Text style={[styles.factCheckGateTitleSans, { fontFamily: fontFamily.body }]}> is starting…</Text>
                </View>
                <Text style={[styles.factCheckGateBody, { fontFamily: fontFamily.body }]}>
                  Wait until live detection is running, then this screen will connect to your server.
                </Text>
                <ActivityIndicator size="small" color="#fafafa" style={{ marginTop: spacing.md }} />
              </>
            ) : null}
            {deluluReady && (cloudHealth === 'idle' || cloudHealth === 'checking') ? (
              <>
                <Text style={[styles.factCheckGateTitleMono, { fontFamily: fontFamily.body }]}>Checking server…</Text>
                <Text style={[styles.factCheckGateBody, { fontFamily: fontFamily.body }]}>
                  Verifying your Node backend at EXPO_PUBLIC_API_BASE_URL.
                </Text>
                <ActivityIndicator size="small" color="#fafafa" style={{ marginTop: spacing.md }} />
              </>
            ) : null}
            {deluluReady && cloudHealth === 'fail' ? (
              <>
                <Text style={[styles.factCheckGateTitleMono, { fontFamily: fontFamily.body }]}>AI server not reachable</Text>
                <Text style={[styles.factCheckGateBody, { fontFamily: fontFamily.body }]}>
                  From the project <Text style={styles.factCheckGateBodyEm}>server</Text> folder run{' '}
                  <Text style={styles.factCheckGateBodyEm}>npm start</Text>. Ensure{' '}
                  <Text style={styles.factCheckGateBodyEm}>EXPO_PUBLIC_API_BASE_URL</Text> in your app env matches that
                  server (see server/.env.example).
                </Text>
              </>
            ) : null}
            <Pressable
              onPress={() => navigation.navigate('MainTabs', { screen: 'Dashboard' })}
              style={({ pressed }) => [styles.factCheckGateCtaWrap, pressed && { opacity: 0.92 }]}
              accessibilityRole="button"
              accessibilityLabel="Start Delulu on Dashboard"
            >
              <View style={styles.factCheckGateCtaOuter}>
                <LinearGradient
                  colors={[colors.primary, colors.primaryMuted]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFillObject}
                />
                <View style={styles.factCheckGateCtaInner}>
                  <View style={styles.factCheckGateCtaTitleRow}>
                    <Text
                      style={[
                        styles.factCheckGateCtaLabel,
                        { fontFamily: fontFamily.body, fontSize: fontSize.md, fontWeight: fontWeight.bold },
                      ]}
                    >
                      Start{' '}
                    </Text>
                    <Text style={styles.factCheckGateCtaDelulu}>Delulu</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={28} color="#fff" />
                </View>
              </View>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  analysisOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 50,
    paddingHorizontal: spacing.lg,
  },
  factCheckGateRoot: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 120,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  factCheckGateBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
  },
  factCheckGateBackRow: {
    position: 'absolute',
    left: spacing.base,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    zIndex: 2,
  },
  factCheckGateBackText: {
    color: '#e5e5e5',
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
  },
  factCheckGateCard: {
    borderRadius: 16,
    padding: spacing.xl,
    maxWidth: 360,
    width: '100%',
    alignSelf: 'center',
    backgroundColor: '#0a0a0a',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  factCheckGateTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    marginBottom: spacing.sm,
    gap: 0,
  },
  factCheckGateDelulu: {
    fontFamily: 'Lobster_400Regular',
    fontSize: 26,
    color: '#fafafa',
  },
  factCheckGateTitleSans: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    color: '#fafafa',
  },
  factCheckGateTitleMono: {
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    color: '#fafafa',
    marginBottom: spacing.sm,
  },
  factCheckGateBody: {
    color: '#a3a3a3',
    fontSize: fontSize.sm,
    lineHeight: 22,
  },
  factCheckGateBodyEm: {
    fontWeight: fontWeight.semibold,
    color: '#d4d4d4',
  },
  factCheckGateCtaWrap: {
    marginTop: spacing.lg,
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
  },
  factCheckGateCtaOuter: {
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
  },
  factCheckGateCtaInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.base,
    borderRadius: 16,
    gap: spacing.sm,
  },
  factCheckGateCtaTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  factCheckGateCtaLabel: {
    color: '#fff',
  },
  factCheckGateCtaDelulu: {
    fontFamily: 'Lobster_400Regular',
    fontSize: 24,
    color: '#fff',
  },
  analysisCard: {
    borderRadius: 16,
    padding: spacing.xl,
    alignItems: 'center',
    maxWidth: 320,
    width: '100%',
  },
  container: { flex: 1 },
  flex: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: spacing.base },
  scrollContentTouch: { flexGrow: 1 },
  dismissArea: { minHeight: 48 },
  previewCard: { marginBottom: spacing.sm },
  previewImage: { width: '100%', height: 140, borderRadius: 12 },
  previewVideo: { width: '100%', height: 160, borderRadius: 12, backgroundColor: '#000' },
  sectionTitle: { marginBottom: spacing.sm },
  historySectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  rowPressed: { opacity: 0.9 },
  historyCard: { marginBottom: spacing.sm },
  historyRowOuter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  historyRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  historyDeleteBtn: {
    paddingVertical: spacing.sm,
    paddingLeft: spacing.sm,
  },
  thumbWrap: {
    width: 56,
    height: 56,
    borderRadius: 10,
    overflow: 'hidden',
    marginRight: spacing.md,
    position: 'relative',
  },
  thumb: { width: '100%', height: '100%' },
  videoBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyBody: { flex: 1 },
  historyTitle: {},
  historyMeta: { marginTop: 2 },
  historyPillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  mediaTypeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  mediaTypeBadgeText: {},
  resultPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: 6,
  },
  resultPillText: {},
  footer: {
    paddingTop: spacing.sm,
    alignItems: 'center',
  },
  footerPinned: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  composerOuter: {
    alignSelf: 'center',
  },
  composerShell: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  composerMediaCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    padding: 2,
    flexShrink: 0,
  },
  composerClusterDivider: {
    width: StyleSheet.hairlineWidth * 2,
    alignSelf: 'stretch',
    opacity: 0.85,
    marginVertical: 4,
    borderRadius: 1,
  },
  composerMediaHit: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  composerBtnPressed: { opacity: 0.88 },
  composerDisabled: { opacity: 0.42 },
  cancelBusyBtn: {
    marginTop: spacing.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xl,
    borderRadius: 12,
    borderWidth: 1,
  },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 999,
    paddingLeft: spacing.sm,
    paddingRight: 4,
    minWidth: 0,
  },
  input: {
    flex: 1,
    paddingHorizontal: spacing.xs,
    paddingVertical: Platform.OS === 'web' ? 10 : 11,
    borderWidth: 0,
    minWidth: 0,
    minHeight: 44,
  },
  inputTrailingActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  iconBtnInInput: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sendBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
