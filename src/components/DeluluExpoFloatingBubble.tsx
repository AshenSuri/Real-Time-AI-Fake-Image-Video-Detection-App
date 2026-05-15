/**
 * In-app floating Delulu control for Expo Go / iOS / any build without the Android native overlay module.
 * Interactive bubble + panel: clear prediction readout, dismiss to “ready for next”, backdrop tap to close.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withRepeat,
  withSequence,
  withTiming,
  runOnJS,
  FadeInDown,
  FadeIn,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useAppStore } from '../context/AppStoreContext';
import { useTheme } from '../context/ThemeContext';
import { isAndroidLiveDeluluAvailable } from '../services/androidLiveDelulu';
import { detectionResultDisplayLabel } from '../detection/classificationUtils';
import type { DetectionResult } from '../store/detectionStore';
import { spacing, fontSize, fontWeight } from '../theme';

const BUBBLE = 58;
const TAP_MAX_MOVE = 14;

function predictionSignature(last: DetectionResult | null, confidence: number): string {
  return `${last ?? 'none'}:${Math.round(confidence)}`;
}

function resultTheme(
  result: DetectionResult | null,
  colors: { success: string; error: string; warning: string; primary: string; textTertiary: string },
): { label: string; pillBg: string; pillText: string; ring: string; glow: string } {
  if (result === 'authentic') {
    return {
      label: 'Authentic',
      pillBg: colors.success + '22',
      pillText: colors.success,
      ring: colors.success,
      glow: colors.success + '55',
    };
  }
  if (result === 'ai_generated') {
    return {
      label: 'AI generated',
      pillBg: colors.error + '22',
      pillText: colors.error,
      ring: colors.error,
      glow: colors.error + '55',
    };
  }
  if (result === 'uncertain') {
    return {
      label: 'Uncertain',
      pillBg: colors.warning + '28',
      pillText: colors.warning,
      ring: colors.warning,
      glow: colors.warning + '55',
    };
  }
  return {
    label: 'Listening',
    pillBg: colors.textTertiary + '22',
    pillText: colors.textTertiary,
    ring: colors.primary,
    glow: colors.primary + '44',
  };
}

export function DeluluExpoFloatingBubble() {
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const { detection, stopDetection } = useAppStore();

  const deluluOn = detection.status === 'active' || detection.status === 'initializing';
  const useNativeOverlay = Platform.OS === 'android' && isAndroidLiveDeluluAvailable();

  const [expanded, setExpanded] = useState(false);
  /** After “Dismiss & next”, hide hero until engine produces a different signature. */
  const [awaitingNext, setAwaitingNext] = useState(false);
  const dismissedSigRef = useRef<string | null>(null);

  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const pulse = useSharedValue(1);

  const sig = predictionSignature(detection.lastResult, detection.confidence);

  useEffect(() => {
    if (!awaitingNext || dismissedSigRef.current == null) return;
    if (sig !== dismissedSigRef.current) {
      dismissedSigRef.current = null;
      setAwaitingNext(false);
    }
  }, [sig, awaitingNext]);

  useEffect(() => {
    if (!deluluOn) {
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(withTiming(1.08, { duration: 1000 }), withTiming(1, { duration: 1000 })),
      -1,
      true,
    );
    return () => {
      pulse.value = 1;
    };
  }, [deluluOn, pulse]);

  const toggleExpand = useCallback(() => {
    setExpanded((e) => !e);
  }, []);

  const collapse = useCallback(() => setExpanded(false), []);

  const onDismissReadyForNext = useCallback(() => {
    dismissedSigRef.current = sig;
    setAwaitingNext(true);
    setExpanded(false);
  }, [sig]);

  const panGesture = Gesture.Pan()
    .onBegin(() => {
      startX.value = panX.value;
      startY.value = panY.value;
    })
    .onUpdate((e) => {
      panX.value = startX.value + e.translationX;
      panY.value = startY.value + e.translationY;
    })
    .onEnd((e) => {
      const ax = Math.abs(e.translationX);
      const ay = Math.abs(e.translationY);
      if (ax < TAP_MAX_MOVE && ay < TAP_MAX_MOVE) {
        runOnJS(toggleExpand)();
      }
      panX.value = withSpring(panX.value, { damping: 20, stiffness: 220 });
      panY.value = withSpring(panY.value, { damping: 20, stiffness: 220 });
    });

  const bubbleGroupStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: panX.value }, { translateY: panY.value }],
  }));

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const onStop = () => {
    setExpanded(false);
    setAwaitingNext(false);
    dismissedSigRef.current = null;
    void stopDetection();
  };

  if (Platform.OS === 'web') {
    return null;
  }

  if (!deluluOn || useNativeOverlay) {
    return null;
  }

  const rt = awaitingNext ? null : detection.lastResult;
  const themeForBubble = resultTheme(rt, colors);
  const displayLabel = detection.lastResult != null ? detectionResultDisplayLabel(detection.lastResult) : null;
  const confPct = Math.round(Math.max(0, Math.min(100, detection.confidence)));

  const bottomPad = Math.max(insets.bottom, spacing.sm) + spacing.md + 72;
  const rightPad = Math.max(insets.right, spacing.sm) + spacing.sm;

  const showHero = !awaitingNext && detection.lastResult != null;
  const showStarting = detection.status === 'initializing';
  const cardWidth = Math.min(300, Math.max(260, windowWidth - spacing.base * 2));

  return (
    <View style={styles.layer} pointerEvents="box-none">
      {expanded ? (
        <Pressable style={styles.backdrop} onPress={collapse} accessibilityLabel="Close Delulu panel" />
      ) : null}

      <Animated.View
        style={[styles.anchor, { bottom: bottomPad, right: rightPad, zIndex: 2 }, bubbleGroupStyle]}
        pointerEvents="box-none"
      >
        <GestureDetector gesture={panGesture}>
          <Animated.View style={pulseStyle}>
            <LinearGradient
              colors={[colors.surfaceElevated, colors.surface]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={[
                styles.bubble,
                {
                  borderColor: themeForBubble.ring,
                  shadowColor: themeForBubble.ring,
                },
              ]}
            >
              {awaitingNext ? (
                <Ionicons name="checkmark-circle" size={28} color={themeForBubble.ring} />
              ) : (
                <Ionicons name="pulse" size={26} color={themeForBubble.ring} />
              )}
              {showHero ? (
                <View style={[styles.bubbleBadge, { backgroundColor: themeForBubble.pillBg }]}>
                  <Text style={[styles.bubbleBadgeText, { color: themeForBubble.pillText, fontFamily: fontFamily.body }]}>
                    {confPct}%
                  </Text>
                </View>
              ) : null}
            </LinearGradient>
          </Animated.View>
        </GestureDetector>

        {expanded ? (
          <Animated.View entering={FadeInDown.duration(260).springify()} style={[styles.cardWrap, { width: cardWidth }]}>
            <LinearGradient
              colors={[colors.surfaceElevated, colors.surface]}
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={[styles.card, { borderColor: colors.border }]}
            >
              <View style={styles.cardHeader}>
                <Text style={[styles.cardHeaderTitle, { color: colors.text, fontFamily: fontFamily.body }]}>
                  Delulu live
                </Text>
                <Pressable
                  onPress={collapse}
                  hitSlop={12}
                  style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}
                  accessibilityLabel="Close panel"
                >
                  <Ionicons name="chevron-down" size={22} color={colors.textSecondary} />
                </Pressable>
              </View>

              <Text style={[styles.hint, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
                {Platform.OS === 'android'
                  ? 'Expo Go: overlay stays inside this app. Dev build adds system-wide capture.'
                  : 'Runs while this app is open.'}
              </Text>

              {awaitingNext ? (
                <Animated.View entering={FadeIn.duration(200)} style={[styles.readyBox, { borderColor: colors.primary + '44' }]}>
                  <Ionicons name="hourglass-outline" size={22} color={colors.primary} style={{ marginBottom: spacing.xs }} />
                  <Text style={[styles.readyTitle, { color: colors.text, fontFamily: fontFamily.body }]}>
                    Ready for next scan
                  </Text>
                  <Text style={[styles.readySub, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                    The next engine update will show here. You can keep Delulu running.
                  </Text>
                </Animated.View>
              ) : showStarting ? (
                <View style={[styles.block, { backgroundColor: colors.primary + '12' }]}>
                  <Text style={[styles.blockTitle, { color: colors.text, fontFamily: fontFamily.body }]}>Starting…</Text>
                  <Text style={[styles.blockSub, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                    Initializing detection engine.
                  </Text>
                </View>
              ) : showHero ? (
                <Animated.View entering={FadeIn.duration(240)} style={styles.hero}>
                  <View style={[styles.pill, { backgroundColor: themeForBubble.pillBg }]}>
                    <Text style={[styles.pillText, { color: themeForBubble.pillText, fontFamily: fontFamily.body }]}>
                      {displayLabel}
                    </Text>
                  </View>
                  <Text style={[styles.confHuge, { color: colors.text, fontFamily: fontFamily.body }]}>
                    {confPct > 0 ? `${confPct}%` : '—'}
                  </Text>
                  <Text style={[styles.confCaption, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                    Model confidence (latest sample)
                  </Text>
                </Animated.View>
              ) : (
                <View style={[styles.block, { backgroundColor: colors.border + '33' }]}>
                  <Text style={[styles.blockTitle, { color: colors.text, fontFamily: fontFamily.body }]}>Waiting…</Text>
                  <Text style={[styles.blockSub, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                    No result yet. The next classification will appear here.
                  </Text>
                </View>
              )}

              <View style={[styles.statusRow, { borderTopColor: colors.border }]}>
                <View style={[styles.dot, { backgroundColor: colors.success }]} />
                <Text style={[styles.statusText, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                  {detection.status === 'initializing' ? 'Connecting…' : 'Live · sampling'}
                </Text>
              </View>

              <View style={styles.actions}>
                <Pressable
                  onPress={onDismissReadyForNext}
                  style={({ pressed }) => [
                    styles.btnSecondary,
                    { borderColor: colors.primary, opacity: pressed ? 0.85 : 1 },
                  ]}
                >
                  <Ionicons name="refresh-outline" size={18} color={colors.primary} style={{ marginRight: 6 }} />
                  <Text style={[styles.btnSecondaryText, { color: colors.primary, fontFamily: fontFamily.body }]}>
                    Dismiss & next scan
                  </Text>
                </Pressable>
                <Pressable
                  onPress={onStop}
                  style={({ pressed }) => [
                    styles.btnDanger,
                    { backgroundColor: colors.error, opacity: pressed ? 0.88 : 1 },
                  ]}
                >
                  <Ionicons name="stop-circle" size={18} color="#fff" style={{ marginRight: 6 }} />
                  <Text style={[styles.btnDangerText, { fontFamily: fontFamily.body }]}>Stop Delulu</Text>
                </Pressable>
              </View>
            </LinearGradient>
          </Animated.View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.28)',
    zIndex: 1,
  },
  anchor: {
    position: 'absolute',
    alignItems: 'flex-end',
  },
  bubble: {
    width: BUBBLE,
    height: BUBBLE,
    borderRadius: BUBBLE / 2,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 14,
    overflow: 'visible',
  },
  bubbleBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 28,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  cardWrap: {
    marginTop: spacing.sm,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: spacing.base,
    overflow: 'hidden',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  cardHeaderTitle: {
    fontSize: fontSize.lg,
    fontWeight: '700',
  },
  iconBtn: {
    padding: 4,
  },
  hint: {
    fontSize: fontSize.xs,
    lineHeight: 16,
    marginBottom: spacing.md,
  },
  hero: {
    marginBottom: spacing.md,
  },
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: 999,
    marginBottom: spacing.sm,
  },
  pillText: {
    fontSize: fontSize.sm,
    fontWeight: '700',
  },
  confHuge: {
    fontSize: 44,
    fontWeight: '800',
    letterSpacing: -1,
  },
  confCaption: {
    fontSize: fontSize.xs,
    marginTop: 2,
  },
  block: {
    borderRadius: 12,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  blockTitle: {
    fontSize: fontSize.md,
    fontWeight: '600',
    marginBottom: spacing.xs,
  },
  blockSub: {
    fontSize: fontSize.sm,
    lineHeight: 20,
  },
  readyBox: {
    borderRadius: 14,
    borderWidth: 1.5,
    padding: spacing.md,
    marginBottom: spacing.md,
    alignItems: 'center',
  },
  readyTitle: {
    fontSize: fontSize.md,
    fontWeight: '700',
    textAlign: 'center',
  },
  readySub: {
    fontSize: fontSize.xs,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm,
    marginBottom: spacing.md,
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: fontSize.xs,
  },
  actions: {
    gap: spacing.sm,
  },
  btnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderRadius: 12,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
  },
  btnSecondaryText: {
    fontSize: fontSize.sm,
    fontWeight: '700',
  },
  btnDanger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
  },
  btnDangerText: {
    color: '#fff',
    fontSize: fontSize.sm,
    fontWeight: '700',
  },
});
