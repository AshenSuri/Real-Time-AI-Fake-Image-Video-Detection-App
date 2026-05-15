/**
 * DashboardScreen: detection status, start/stop, performance indicators, FAB.
 * Card-based layout with animated state changes.
 */

import React, { useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withRepeat,
  withSequence,
  withTiming,
  runOnJS,
  interpolate,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Card } from '../components/Card';
import { Header } from '../components/Header';
import { StatusIndicator } from '../components/StatusIndicator';
import { useTheme } from '../context/ThemeContext';
import { useAppStore } from '../context/AppStoreContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainTabsParamList } from '../navigation/MainTabs';
import type { DetectionRecord } from '../store/detectionStore';
import { supportsFloatingDetection } from '../utils/platformCapabilities';
import { startAndroidFloatingTapDetection, isAndroidLiveDeluluAvailable } from '../services/androidLiveDelulu';

type ThemeFontWeight = typeof fontWeight;

/** Match MainTabs floating bar: height + bottom margin so footer sits above it. */
const TAB_BAR_OFFSET = 64 + spacing.sm;

const SOURCE_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  Dashboard: 'pulse-outline',
};

/** Live dashboard detection activity (records from PUSH_RECENT). */
const MEDIA_SOURCES = ['Dashboard'] as const;

/** Stats for dashboard-sourced detection records. */
function usePerMediaStats(recentResults: DetectionRecord[]): { detected: number; successRatePct: number }[] {
  return MEDIA_SOURCES.map((source) => {
    const forSource = recentResults.filter((r) => r.source === source);
    const detected = forSource.length;
    const authentic = forSource.filter((r) => r.result === 'authentic').length;
    const successRatePct = detected > 0 ? Math.round((authentic / detected) * 100) : 0;
    return { detected, successRatePct };
  });
}

function LastActivityRow({
  mediaSource,
  detected,
  successRatePct,
  isLast,
  colors,
  fontFamily,
  fontSize,
  fontWeight,
  onPress,
}: {
  mediaSource: string;
  detected: number;
  successRatePct: number;
  isLast: boolean;
  colors: Record<string, string>;
  fontFamily: Record<string, string>;
  fontSize: Record<string, number>;
  fontWeight: ThemeFontWeight;
  onPress?: () => void;
}) {
  const icon = SOURCE_ICON[mediaSource] ?? 'globe-outline';
  const rowContent = (
    <>
      <View style={[styles.activityRowIconWrap, { backgroundColor: colors.primary + '18' }]}>
        <Ionicons name={icon} size={20} color={colors.primary} />
      </View>
      <Text
        style={[styles.activitySource, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}
        numberOfLines={1}
      >
        {mediaSource}
      </Text>
      <View style={styles.mediaStats}>
        <View style={[styles.mediaStat, { borderRightWidth: 1, borderRightColor: colors.border }]}>
          <Text style={[styles.mediaStatValue, { color: colors.primary, fontFamily: fontFamily.body, fontSize: fontSize.md, fontWeight: fontWeight.semibold }]}>
            {detected}
          </Text>
          <Text style={[styles.mediaStatLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.xs }]}>
            Detected
          </Text>
        </View>
        <View style={styles.mediaStat}>
          <Text style={[styles.mediaStatValue, { color: colors.success, fontFamily: fontFamily.body, fontSize: fontSize.md, fontWeight: fontWeight.semibold }]}>
            {successRatePct}%
          </Text>
          <Text style={[styles.mediaStatLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.xs }]}>
            Success rate
          </Text>
        </View>
      </View>
    </>
  );
  return (
    <Pressable
      onPress={onPress}
      style={[styles.activityRow, !isLast && { borderBottomWidth: 1, borderBottomColor: colors.border }]}
    >
      {rowContent}
    </Pressable>
  );
}

export function DashboardScreen() {
  const navigation = useNavigation<BottomTabNavigationProp<MainTabsParamList, 'Dashboard'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily, isDark } = theme;
  const { detection, startDetection, stopDetection, settings } = useAppStore();
  const perMediaStats = usePerMediaStats(detection.recentResults);
  const parentNav = navigation.getParent() as { navigate: (name: string, params?: { source: string }) => void } | undefined;

  const detectionActive = detection.status === 'active';
  const isInitializing = detection.status === 'initializing';
  const deluluStarted = detectionActive || isInitializing;
  const processingLabel =
    detection.status === 'initializing'
      ? 'Initializing...'
      : detection.status === 'active'
        ? 'Analyzing frames...'
        : 'Idle';

  const dragX = useSharedValue(0);
  const SWIPE_THRESHOLD = 48;

  const triggerStart = () => void startDetection();
  const triggerStop = () => void stopDetection();

  const onStartFloatingTap = () => {
    void (async () => {
      if (!supportsFloatingDetection) return;
      if (deluluStarted) {
        Alert.alert(
          'Stop Delulu first',
          'Turn off continuous Delulu detection before starting the floating tap scanner.',
        );
        return;
      }
      try {
        await startAndroidFloatingTapDetection();
        Alert.alert(
          'Floating detector',
          'Switch to another app, then tap the floating dot to capture and analyze the current screen once.',
        );
      } catch (e) {
        if (__DEV__) console.warn('[Dashboard] floating tap', e);
      }
    })();
  };

  const panGesture = Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-20, 20])
    .minDistance(10)
    .onUpdate((e) => {
      dragX.value = e.translationX;
    })
    .onEnd((e) => {
      const dx = e.translationX;
      const vx = e.velocityX;
      if (dx > SWIPE_THRESHOLD || vx > 180) {
        runOnJS(triggerStart)();
      } else if (dx < -SWIPE_THRESHOLD || vx < -180) {
        runOnJS(triggerStop)();
      }
      dragX.value = withSpring(0);
    });

  const iconOffset = useSharedValue(0);
  const statusTransition = useSharedValue(detectionActive ? 1 : 0);

  useEffect(() => {
    statusTransition.value = withTiming(detectionActive ? 1 : 0, {
      duration: 1400,
    });
  }, [detectionActive]);

  const statusActiveGradientStyle = useAnimatedStyle(() => ({
    opacity: statusTransition.value,
  }));

  const statusStoppedGradientStyle = useAnimatedStyle(() => ({
    opacity: interpolate(statusTransition.value, [0, 1], [1, 0]),
  }));

  const statusStoppedGlassStyle = useAnimatedStyle(() => ({
    opacity: interpolate(statusTransition.value, [0, 1], [1, 0]),
  }));

  const statusActiveGlassStyle = useAnimatedStyle(() => ({
    opacity: statusTransition.value,
  }));

  useEffect(() => {
    iconOffset.value = 0;
    iconOffset.value = withRepeat(
      withSequence(
        withTiming(detectionActive ? -6 : 6, { duration: 600 }),
        withTiming(0, { duration: 600 })
      ),
      -1,
      true
    );
  }, [detectionActive]);

  const mainButtonStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value * 0.3 }],
  }));

  const buttonGradientActive = useSharedValue(detectionActive ? 1 : 0);
  useEffect(() => {
    buttonGradientActive.value = withTiming(detectionActive ? 1 : 0, { duration: 450 });
  }, [detectionActive]);
  const mainButtonGradientBaseStyle = useAnimatedStyle(() => ({
    opacity: interpolate(buttonGradientActive.value, [0, 1], [1, 0]),
  }));
  const mainButtonGradientActiveStyle = useAnimatedStyle(() => ({
    opacity: buttonGradientActive.value,
  }));

  const iconAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: iconOffset.value }],
  }));

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title="Delulu"
        titleFontFamily="Lobster_400Regular"
        titleAccessory={
          <View style={styles.deluluHeaderModes} accessibilityRole="summary">
            <View
              style={[styles.deluluHeaderMode, deluluStarted && styles.deluluHeaderModeDimmed]}
              accessibilityLabel="Out of Delulu"
              accessibilityState={{ selected: !deluluStarted }}
            >
              <Ionicons
                name="moon-outline"
                size={22}
                color={!deluluStarted ? colors.primary : colors.textTertiary}
              />
            </View>
            <View style={[styles.deluluHeaderDivider, { backgroundColor: colors.border }]} />
            <View
              style={[styles.deluluHeaderMode, !deluluStarted && styles.deluluHeaderModeDimmed]}
              accessibilityLabel={isInitializing ? 'Delulu starting' : 'Delulu started'}
              accessibilityState={{ selected: deluluStarted }}
            >
              <Ionicons
                name={isInitializing ? 'hourglass-outline' : 'pulse'}
                size={22}
                color={
                  deluluStarted
                    ? isInitializing
                      ? colors.warning
                      : colors.success
                    : colors.textTertiary
                }
              />
            </View>
          </View>
        }
        leftAction={{
          icon: 'add',
          onPress: () => (navigation.getParent() as { navigate: (name: string) => void })?.navigate('AddContent'),
        }}
        rightAction={{ avatar: true, onPress: () => (navigation.getParent() as { navigate: (n: string) => void })?.navigate('Profile') }}
      />

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + TAB_BAR_OFFSET + spacing.base + 100 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View
          style={[
            styles.statusCardWrap,
            {
              borderColor: isDark ? colors.border + '40' : colors.border,
              backgroundColor: isDark ? '#030306' : '#b8bdc9',
              ...(isDark ? {} : { shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.04, shadowRadius: 3, elevation: 1 }),
            },
          ]}
        >
          <LinearGradient
            colors={[
              colors.surface,
              colors.surface,
              colors.surfaceElevated,
              colors.surface,
            ]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <Animated.View style={[StyleSheet.absoluteFill, statusStoppedGradientStyle]}>
            <LinearGradient
              colors={[
                colors.surface,
                colors.surface,
                colors.error + '12',
                colors.surface,
              ]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, statusActiveGradientStyle]}>
            <LinearGradient
              colors={[
                colors.surface,
                colors.surface,
                colors.success + '12',
                colors.surface,
              ]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
          <Animated.View
            style={[
              styles.statusCardGlass,
              { backgroundColor: colors.error + '06' },
              statusStoppedGlassStyle,
            ]}
          />
          <Animated.View
            style={[
              styles.statusCardGlass,
              { backgroundColor: colors.success + '06' },
              statusActiveGlassStyle,
            ]}
          />
          <View style={[styles.statusCard, { padding: spacing.lg }]}>
            <View style={styles.statusRow}>
              <View>
                <Text
                  style={[
                    styles.statusLabel,
                    {
                      color: isDark ? colors.textSecondary : colors.text,
                      fontFamily: fontFamily.body,
                      fontSize: fontSize.sm,
                      fontWeight: fontWeight.medium,
                      opacity: isDark ? 1 : 0.85,
                    },
                  ]}
                >
                  Detection status
                </Text>
                <StatusIndicator
                  status={detectionActive ? 'active' : 'inactive'}
                  label={detectionActive ? 'Active' : 'Inactive'}
                  showPulse={detectionActive}
                  labelColor={!detectionActive && !isDark ? colors.primary : undefined}
                />
              </View>
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: detectionActive
                      ? colors.success + '20'
                      : isDark
                        ? colors.border
                        : colors.primary + '12',
                    borderWidth: !isDark && !detectionActive ? 1 : 0,
                    borderColor: !isDark && !detectionActive ? colors.primary + '22' : 'transparent',
                  },
                ]}
              >
                <View
                  style={[
                    styles.badgeDot,
                    {
                      backgroundColor: detectionActive
                        ? colors.success
                        : isDark
                          ? colors.textTertiary
                          : colors.primary + 'cc',
                    },
                  ]}
                />
                <Text
                  style={[
                    styles.badgeText,
                    {
                      color: detectionActive
                        ? colors.success
                        : isDark
                          ? colors.textSecondary
                          : colors.primary,
                      fontFamily: fontFamily.body,
                      fontSize: fontSize.xs,
                      fontWeight: fontWeight.semibold,
                    },
                  ]}
                >
                  {detectionActive ? 'Monitoring' : 'Paused'}
                </Text>
              </View>
            </View>
            {deluluStarted && isAndroidLiveDeluluAvailable() ? (
              <Text
                style={{
                  marginTop: spacing.md,
                  color: colors.textSecondary,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.xs,
                  lineHeight: 18,
                }}
              >
                Look for the circular Delulu button near the bottom-right of your screen (above the system nav bar).
                Drag it to move; tap it for the live summary card.
              </Text>
            ) : deluluStarted && !isAndroidLiveDeluluAvailable() ? (
              <Text
                style={{
                  marginTop: spacing.md,
                  color: colors.textSecondary,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.xs,
                  lineHeight: 18,
                }}
              >
                A draggable Delulu button appears on top of this app (bottom-right). Expo Go cannot draw over other
                apps — use <Text style={{ fontWeight: fontWeight.semibold }}>npx expo run:android</Text> for that.
              </Text>
            ) : null}
          </View>
        </View>

        <Text
          style={[
            styles.sectionTitle,
            {
              color: colors.textSecondary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.sm,
              fontWeight: fontWeight.medium,
            },
          ]}
        >
          System
        </Text>

        <Card variant="outlined" padding="base" style={styles.sysCard}>
          <View style={styles.sysSingleRow}>
            <View style={styles.sysHalf}>
              <Ionicons name="analytics-outline" size={22} color={colors.primary} />
              <View style={styles.sysContent}>
                <Text style={[styles.sysLabel, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.base }]}>
                  Processing status
                </Text>
                <Text style={[styles.sysValue, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
                  {processingLabel}
                </Text>
              </View>
            </View>
            <View style={[styles.sysVerticalDivider, { backgroundColor: colors.border }]} />
            <View style={styles.sysHalf}>
              <Ionicons name="battery-charging-outline" size={22} color={colors.success} />
              <View style={styles.sysContent}>
                <Text style={[styles.sysLabel, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.base }]}>
                  Battery optimization
                </Text>
                <Text style={[styles.sysValue, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }]}>
                  {settings.batteryOptimization ? 'Optimized' : 'High performance'}
                </Text>
              </View>
            </View>
          </View>
        </Card>

        <Text
          style={[
            styles.sectionTitle,
            {
              color: colors.textSecondary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.sm,
              fontWeight: fontWeight.medium,
            },
          ]}
        >
          Floating tap scan
        </Text>
        <Card variant="outlined" padding="base" style={styles.sysCard}>
          {supportsFloatingDetection ? (
            <>
              <Text
                style={{
                  color: colors.textSecondary,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.sm,
                  marginBottom: spacing.sm,
                  lineHeight: 20,
                }}
              >
                Only the current screen frame is captured when you tap the floating detector — nothing is recorded continuously.
              </Text>
              <Pressable
                onPress={onStartFloatingTap}
                disabled={deluluStarted}
                style={({ pressed }) => [
                  styles.floatingTapBtn,
                  {
                    backgroundColor: deluluStarted ? colors.border : colors.primary,
                    opacity: pressed ? 0.88 : 1,
                  },
                ]}
              >
                <Ionicons name="scan-circle-outline" size={22} color="#fff" style={{ marginRight: spacing.sm }} />
                <Text style={{ color: '#fff', fontFamily: fontFamily.body, fontSize: fontSize.md, fontWeight: fontWeight.semibold }}>
                  Start floating detection
                </Text>
              </Pressable>
            </>
          ) : (
            <Text style={{ color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm, lineHeight: 20 }}>
              Floating screen detection requires an Android development build with overlay and screen-capture permissions (not
              available in Expo Go).
            </Text>
          )}
        </Card>

        <Text
          style={[
            styles.sectionTitle,
            {
              color: colors.textSecondary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.sm,
              fontWeight: fontWeight.medium,
            },
          ]}
        >
          Detection summary
        </Text>
        <Card variant="outlined" padding="base" style={styles.activityCard}>
          {MEDIA_SOURCES.map((source, i) => (
            <LastActivityRow
              key={source}
              mediaSource={source}
              detected={perMediaStats[i].detected}
              successRatePct={perMediaStats[i].successRatePct}
              isLast={i === MEDIA_SOURCES.length - 1}
              colors={colors}
              fontFamily={fontFamily}
              fontSize={fontSize}
              fontWeight={fontWeight}
              onPress={() => parentNav?.navigate('MediaDetail', { source })}
            />
          ))}
        </Card>
      </ScrollView>

      <View
        style={[
          styles.footer,
          {
            bottom: insets.bottom + TAB_BAR_OFFSET + spacing.base,
            paddingHorizontal: spacing.base,
            paddingTop: spacing.base,
            paddingBottom: spacing.base,
            backgroundColor: colors.background,
          },
        ]}
      >
        <GestureDetector gesture={panGesture}>
          <Animated.View style={[styles.mainActionWrap, mainButtonStyle]}>
            <View style={styles.mainButtonOuter}>
              <Animated.View style={[StyleSheet.absoluteFill, mainButtonGradientBaseStyle]}>
                <LinearGradient
                  colors={[colors.primary, colors.primaryMuted]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, mainButtonGradientActiveStyle]}>
                <LinearGradient
                  colors={[colors.error, colors.errorMuted]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
              <View style={styles.mainButton}>
                {detectionActive ? (
                  <>
                    <Animated.View style={iconAnimatedStyle}>
                      <Ionicons name="chevron-back" size={28} color="#fff" />
                    </Animated.View>
                    <View style={styles.mainButtonTitleRow}>
                      <Text
                        style={[
                          styles.mainButtonLabel,
                          { fontFamily: fontFamily.body, fontSize: fontSize.md, fontWeight: fontWeight.bold },
                        ]}
                      >
                        Stop{' '}
                      </Text>
                      <Text style={styles.mainButtonDeluluLogo}>Delulu</Text>
                    </View>
                  </>
                ) : (
                  <>
                    <View style={styles.mainButtonTitleRow}>
                      <Text
                        style={[
                          styles.mainButtonLabel,
                          { fontFamily: fontFamily.body, fontSize: fontSize.md, fontWeight: fontWeight.bold },
                        ]}
                      >
                        Start{' '}
                      </Text>
                      <Text style={styles.mainButtonDeluluLogo}>Delulu</Text>
                    </View>
                    <Animated.View style={iconAnimatedStyle}>
                      <Ionicons name="chevron-forward" size={28} color="#fff" />
                    </Animated.View>
                  </>
                )}
              </View>
            </View>
          </Animated.View>
        </GestureDetector>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  deluluHeaderModes: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  deluluHeaderMode: {
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: 8,
  },
  deluluHeaderModeDimmed: {
    opacity: 0.38,
  },
  deluluHeaderDivider: {
    width: 1,
    height: 18,
  },
  scroll: { paddingHorizontal: spacing.base, paddingTop: spacing.sm },
  statusCardWrap: {
    marginBottom: spacing.xl,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  statusCardGlass: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 16,
  },
  statusCard: {},
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  statusLabel: { marginBottom: 4 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: 20,
    gap: 6,
  },
  badgeDot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: {},
  mainActionWrap: {},
  mainButtonOuter: {
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
  },
  mainButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.base,
    borderRadius: 16,
    gap: spacing.sm,
  },
  mainButtonTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  mainButtonLabel: {
    color: '#fff',
  },
  mainButtonDeluluLogo: {
    fontFamily: 'Lobster_400Regular',
    fontSize: 24,
    color: '#fff',
  },
  mainButtonText: { color: '#fff' },
  sectionTitle: { marginBottom: spacing.sm, paddingHorizontal: 2 },
  sysCard: { marginBottom: spacing.lg },
  sysSingleRow: { flexDirection: 'row', alignItems: 'center' },
  sysHalf: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  sysVerticalDivider: { width: 1, alignSelf: 'stretch', marginHorizontal: spacing.sm },
  sysRow: { flexDirection: 'row', alignItems: 'center' },
  sysContent: { marginLeft: spacing.md, flex: 1 },
  sysLabel: {},
  sysValue: { marginTop: 2 },
  activityCard: { marginBottom: spacing.lg },
  mediaStats: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  mediaStat: {
    paddingLeft: spacing.md,
    paddingRight: spacing.md,
    alignItems: 'center',
    minWidth: 72,
  },
  mediaStatValue: {},
  mediaStatLabel: { marginTop: 2 },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  activityRowIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activitySource: { flex: 1 },
  floatingTapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.base,
    borderRadius: 12,
  },
  quickActions: { marginTop: spacing.xl },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
