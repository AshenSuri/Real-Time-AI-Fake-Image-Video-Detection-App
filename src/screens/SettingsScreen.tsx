/**
 * SettingsScreen: toggles, detection sensitivity slider, theme switcher,
 * battery optimization mode.
 */

import React from 'react';
import { StyleSheet, ScrollView, View, Text, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { Header } from '../components/Header';
import { Card } from '../components/Card';
import { Toggle } from '../components/Toggle';
import { Slider } from '../components/Slider';
import { useTheme } from '../context/ThemeContext';
import { useAppStore } from '../context/AppStoreContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainTabsParamList } from '../navigation/MainTabs';

export function SettingsScreen() {
  const navigation = useNavigation<BottomTabNavigationProp<MainTabsParamList, 'Settings'>>();
  const insets = useSafeAreaInsets();
  const { theme, themeMode, setThemeMode } = useTheme();
  const { colors, fontFamily } = theme;
  const { settings, dispatchSettings } = useAppStore();

  const {
    sensitivity,
    batteryOptimization,
    notifications,
    hapticFeedback,
  } = settings;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header title="Settings" showBack onBack={() => navigation.navigate('Dashboard')} />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xxl + 32 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text
          style={[
            styles.sectionLabel,
            {
              color: colors.textSecondary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.xs,
              fontWeight: fontWeight.medium,
            },
          ]}
        >
          Detection
        </Text>
        <Card variant="outlined" padding="base" style={styles.card}>
          <Slider
            label="Detection sensitivity"
            value={sensitivity}
            onValueChange={(v) => dispatchSettings({ type: 'SET_SENSITIVITY', payload: v })}
            minimumValue={0}
            maximumValue={100}
            valueLabel={(v) => `${v}%`}
          />
        </Card>

        <Text
          style={[
            styles.sectionLabel,
            {
              color: colors.textSecondary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.xs,
              fontWeight: fontWeight.medium,
            },
          ]}
        >
          Appearance
        </Text>
        <Card variant="outlined" padding="base" style={styles.card}>
          <Text
            style={[
              styles.themeLabel,
              {
                color: colors.text,
                fontFamily: fontFamily.body,
                fontSize: fontSize.base,
                fontWeight: fontWeight.medium,
              },
            ]}
          >
            Theme
          </Text>
          <View style={styles.themeOptions}>
            {(
              [
                { mode: 'light' as const, icon: 'sunny-outline' as const, label: 'Light' },
                { mode: 'dark' as const, icon: 'moon-outline' as const, label: 'Dark' },
                { mode: 'system' as const, icon: 'phone-portrait-outline' as const, label: 'System' },
              ] as const
            ).map(({ mode, icon, label }) => {
              const isSelected = themeMode === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => setThemeMode(mode)}
                  style={({ pressed }) => [
                    styles.themeOption,
                    {
                      backgroundColor: isSelected ? colors.primary : 'transparent',
                      borderColor: isSelected ? colors.primary : colors.border,
                      borderWidth: 1,
                      opacity: pressed ? 0.9 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={icon}
                    size={20}
                    color={isSelected ? colors.textInverse : colors.text}
                  />
                  <Text
                    style={[
                      styles.themeOptionLabel,
                      {
                        fontFamily: fontFamily.body,
                        fontWeight: fontWeight.medium,
                        color: isSelected ? colors.textInverse : colors.text,
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>

        <Text
          style={[
            styles.sectionLabel,
            {
              color: colors.textSecondary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.xs,
              fontWeight: fontWeight.medium,
            },
          ]}
        >
          General
        </Text>
        <Card variant="outlined" padding="base" style={styles.card}>
          <Toggle
            label="Battery optimization"
            description="Reduce usage when in background"
            value={batteryOptimization}
            onValueChange={(v) => dispatchSettings({ type: 'SET_BATTERY_OPTIMIZATION', payload: v })}
          />
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <Toggle
            label="Notifications"
            description="Alert when AI content is detected"
            value={notifications}
            onValueChange={(v) => dispatchSettings({ type: 'SET_NOTIFICATIONS', payload: v })}
          />
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          <Toggle
            label="Haptic feedback"
            description="Vibrate on result change"
            value={hapticFeedback}
            onValueChange={(v) => dispatchSettings({ type: 'SET_HAPTIC_FEEDBACK', payload: v })}
          />
        </Card>
      </ScrollView>

      <View style={[styles.footerWrap, { bottom: 64 + insets.bottom }]}>
        <Text
          style={[
            styles.footer,
            {
              color: colors.textTertiary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.xs,
            },
          ]}
        >
          Version 1.0.0
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: spacing.base },
  sectionLabel: {
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
    marginLeft: spacing.xs,
  },
  card: { marginBottom: spacing.sm },
  themeLabel: { marginBottom: spacing.sm },
  themeOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  themeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: 10,
    minWidth: 100,
  },
  themeOptionLabel: { fontSize: 14 },
  divider: { height: 1, marginVertical: spacing.sm },
  footerWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
  },
  footer: {
    textAlign: 'center',
  },
});
