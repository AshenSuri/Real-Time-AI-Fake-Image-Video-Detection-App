/**
 * Full-screen video authenticity workflow: pick/record → interval-sampled frames → POST /api/predict-video
 * (when API URL is set) with hybrid per-frame fallback, SQLite session log, and on-device path when offline.
 */

import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  LayoutAnimation,
} from 'react-native';
import { ExpoVideoEmbed } from '../../components/ExpoVideoEmbed';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { Header } from '../../components/Header';
import { Button } from '../../components/Button';
import { useTheme } from '../../context/ThemeContext';
import { useAppStore } from '../../context/AppStoreContext';
import { useConfirmModal } from '../../context/ConfirmModalContext';
import { pickVideo, recordVideo } from '../../services/factCheckService';
import { importVideoToLocalStorage, userMessageForVideoImportReason } from '../../services/videoImportService';
import { getResolvedApiBaseUrl } from '../../config/apiBaseUrl';
import { friendlyVideoAnalysisError } from '../../utils/mapVideoAnalysisError';
import { useVideoDetection } from './useVideoDetection';
import { VideoAnalysisProgress } from './components/VideoAnalysisProgress';
import { VideoResultSummary } from './components/VideoResultSummary';
import { ParameterAnalysisSection } from './components/ParameterAnalysisSection';
import { AuthenticityForensicSection } from './components/AuthenticityForensicSection';
import { FrameTimeline } from './components/FrameTimeline';
import { FrameInspectModal } from './components/FrameInspectModal';
import { saveVideoDetection, type SaveVideoDetectionResult } from '../../database/videoDetectionDb';
import type { MainStackParamList } from '../../navigation/MainStack';
import { spacing, fontSize, fontWeight } from '../../theme';
import type { VideoFrameAnalysisResult } from './types';

export function VideoDetectionScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'VideoDetection'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const { showConfirm } = useConfirmModal();
  const { classifyImageForVideoFrames, classifyImageLocalOnlyForVideo, detectionEngineReady } = useAppStore();

  const videoDetection = useVideoDetection({
    classifyFrame: classifyImageForVideoFrames,
    classifyLocalOnly: classifyImageLocalOnlyForVideo,
    enableVideoFrameRefine: true,
  });

  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [selectedFrameIndex, setSelectedFrameIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedFrame: VideoFrameAnalysisResult | null =
    videoDetection.result && selectedFrameIndex != null
      ? videoDetection.result.frame_results[selectedFrameIndex] ?? null
      : null;

  const goBack = () => navigation.goBack();

  const onPickGallery = useCallback(async () => {
    try {
      const picked = await pickVideo();
      if (picked.canceled) return;
      const imp = await importVideoToLocalStorage(picked.asset);
      if (!imp.success) {
        showConfirm({
          title: 'Video',
          message: userMessageForVideoImportReason(imp.reason),
          buttons: [{ text: 'OK' }],
        });
        return;
      }
      setPreviewUri(imp.localUri);
      videoDetection.reset();
    } catch (e) {
      const anyErr = e as { code?: string };
      if (anyErr?.code === 'PERMISSION_DENIED') {
        showConfirm({
          title: 'Permission',
          message: userMessageForVideoImportReason('permission_denied'),
          buttons: [{ text: 'OK' }],
        });
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      showConfirm({ title: 'Video', message: msg, buttons: [{ text: 'OK' }] });
    }
  }, [showConfirm, videoDetection]);

  const onRecord = useCallback(async () => {
    try {
      const picked = await recordVideo();
      if (picked.canceled) return;
      const imp = await importVideoToLocalStorage(picked.asset);
      if (!imp.success) {
        showConfirm({
          title: 'Camera',
          message: userMessageForVideoImportReason(imp.reason),
          buttons: [{ text: 'OK' }],
        });
        return;
      }
      setPreviewUri(imp.localUri);
      videoDetection.reset();
    } catch (e) {
      const anyErr = e as { code?: string };
      if (anyErr?.code === 'PERMISSION_DENIED') {
        showConfirm({
          title: 'Permission',
          message: userMessageForVideoImportReason('permission_denied'),
          buttons: [{ text: 'OK' }],
        });
        return;
      }
      const msg = e instanceof Error ? e.message : String(e);
      showConfirm({ title: 'Camera', message: msg, buttons: [{ text: 'OK' }] });
    }
  }, [showConfirm, videoDetection]);

  const onAnalyze = useCallback(async () => {
    if (!previewUri || !detectionEngineReady) return;
    try {
      await videoDetection.run(previewUri);
    } catch {
      /* error state in hook */
    }
  }, [previewUri, videoDetection, detectionEngineReady]);

  const onSave = useCallback(async () => {
    if (!previewUri || !videoDetection.result) return;
    setSaving(true);
    try {
      const agg = videoDetection.result;
      const art = agg.screeningArtifacts;
      const fileName = previewUri.split('/').pop()?.split('?')[0] ?? null;
      let extractedFramesJson: string | null = null;
      let selectedFramesJson: string | null = null;
      try {
        extractedFramesJson = art?.extractedFrames != null ? JSON.stringify(art.extractedFrames) : null;
        selectedFramesJson = art?.selectedFrames != null ? JSON.stringify(art.selectedFrames) : null;
      } catch {
        /* keep nulls */
      }
      const res: SaveVideoDetectionResult = await saveVideoDetection({
        videoUri: previewUri,
        aggregate: agg,
        fileName,
        extractedFramesJson,
        selectedFramesJson,
      });
      if (res.success) {
        showConfirm({ title: 'Saved', message: 'Video analysis stored on this device.', buttons: [{ text: 'OK' }] });
      } else {
        const friendly = friendlyVideoAnalysisError(new Error(res.error), {
          hasApiBaseUrl: Boolean(getResolvedApiBaseUrl()),
        });
        showConfirm({ title: friendly.title, message: friendly.message, buttons: [{ text: 'OK' }] });
      }
    } catch (e) {
      const friendly = friendlyVideoAnalysisError(e, { hasApiBaseUrl: Boolean(getResolvedApiBaseUrl()) });
      showConfirm({ title: friendly.title, message: friendly.message, buttons: [{ text: 'OK' }] });
    } finally {
      setSaving(false);
    }
  }, [previewUri, videoDetection.result, showConfirm]);

  const toggleExpand = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((x) => !x);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <Header title="Video authenticity" showBack onBack={goBack} />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xxl }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.lead, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
          When the backend URL is set, sampled frames are sent in one batch to POST /api/predict-video (keys stay on
          the server). Otherwise the app uses on-device / per-frame fallbacks. Results are probabilistic, not proof.
        </Text>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={onPickGallery}
            style={({ pressed }) => [
              styles.actionChip,
              { borderColor: colors.border, backgroundColor: colors.surface },
              pressed && { opacity: 0.85 },
            ]}
          >
            <Ionicons name="images-outline" size={20} color={colors.primary} />
            <Text style={[styles.actionLabel, { color: colors.text, fontFamily: fontFamily.body }]}>Library</Text>
          </Pressable>
          <Pressable
            onPress={onRecord}
            style={({ pressed }) => [
              styles.actionChip,
              { borderColor: colors.border, backgroundColor: colors.surface },
              pressed && { opacity: 0.85 },
            ]}
          >
            <Ionicons name="videocam-outline" size={20} color={colors.primary} />
            <Text style={[styles.actionLabel, { color: colors.text, fontFamily: fontFamily.body }]}>Record</Text>
          </Pressable>
        </View>

        {previewUri ? (
          <View style={[styles.previewCard, { borderColor: colors.border, backgroundColor: colors.surface }]}>
            <Text style={[styles.previewTitle, { color: colors.text, fontFamily: fontFamily.body }]}>Preview</Text>
            <ExpoVideoEmbed
              uri={previewUri}
              style={styles.video}
              contentFit="contain"
              nativeControls
              loop
            />
            <Button
              title={videoDetection.busy ? 'Analyzing…' : 'Analyze video'}
              onPress={onAnalyze}
              loading={videoDetection.busy}
              disabled={!detectionEngineReady || videoDetection.busy}
              fullWidth
              style={{ marginTop: spacing.md }}
            />
          </View>
        ) : null}

        <VideoAnalysisProgress progress={videoDetection.progress} busy={videoDetection.busy} />

        {videoDetection.error ? (
          <Text style={[styles.error, { color: colors.error, fontFamily: fontFamily.body }]}>
            {friendlyVideoAnalysisError(videoDetection.error, { hasApiBaseUrl: Boolean(getResolvedApiBaseUrl()) })
              .message}
          </Text>
        ) : null}

        {videoDetection.busy ? (
          <Button title="Cancel" variant="secondary" onPress={videoDetection.cancel} fullWidth style={{ marginTop: spacing.md }} />
        ) : null}

        {videoDetection.result ? (
          <>
            <VideoResultSummary aggregate={videoDetection.result} />
            <ParameterAnalysisSection aggregate={videoDetection.result} />
            <AuthenticityForensicSection aggregate={videoDetection.result} />
            <Pressable onPress={toggleExpand} style={styles.expandHeader}>
              <Text style={[styles.expandTitle, { color: colors.primary, fontFamily: fontFamily.body }]}>
                {expanded ? 'Hide' : 'Show'} forensic timeline & frames
              </Text>
              <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={20} color={colors.primary} />
            </Pressable>
            {expanded ? (
              <FrameTimeline
                frames={videoDetection.result.frame_results}
                selectedIndex={selectedFrameIndex}
                onSelectFrame={(i) => setSelectedFrameIndex(i)}
              />
            ) : null}
            <Button title={saving ? 'Saving…' : 'Save to device history'} onPress={onSave} loading={saving} disabled={saving} fullWidth style={{ marginTop: spacing.lg }} />
          </>
        ) : null}
      </ScrollView>

      <FrameInspectModal
        visible={selectedFrameIndex != null && !!selectedFrame}
        frame={selectedFrame}
        onClose={() => setSelectedFrameIndex(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: spacing.base, paddingTop: spacing.md },
  lead: { fontSize: fontSize.sm, lineHeight: 20, marginBottom: spacing.md },
  actionsRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg },
  actionChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: 12,
    borderWidth: 1,
  },
  actionLabel: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold },
  previewCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: spacing.base,
    marginBottom: spacing.md,
  },
  previewTitle: { fontSize: fontSize.sm, marginBottom: spacing.sm, fontWeight: fontWeight.semibold },
  video: { width: '100%', height: 200, borderRadius: 10, backgroundColor: '#000' },
  error: { marginTop: spacing.md, fontSize: fontSize.sm },
  expandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    paddingVertical: spacing.sm,
  },
  expandTitle: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold },
});
