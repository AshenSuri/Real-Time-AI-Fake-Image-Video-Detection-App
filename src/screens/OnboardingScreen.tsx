/**
 * OnboardingScreen: 4-stage workflow intro on first launch.
 * Stage 4 includes terms & conditions and an Accept button.
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../context/ThemeContext';
import { Button } from '../components/Button';
import { spacing, fontSize, fontWeight } from '../theme';
import type { RootStackParamList } from '../navigation/RootNavigator';

export const ONBOARDING_COMPLETED_KEY = '@onboarding_completed';

const STAGES = [
  {
    title: 'Detect AI vs real',
    body: 'This system helps you tell if images or videos are human-made or AI-generated.',
    icon: 'scan-outline' as const,
  },
  {
    title: 'Paste or capture',
    body: 'Paste a URL, pick from your gallery, or use the overlay to check content in real time.',
    icon: 'link-outline' as const,
  },
  {
    title: 'See results & history',
    body: 'Get a clear result and keep a history of your checks for quick reference.',
    icon: 'list-outline' as const,
  },
];

const TERMS_TEXT = `Terms and Conditions

1. Use of the service
This AI Fake Detection app is for personal use to help you assess whether content may be human-made or AI-generated. Results are indicative only and not a guarantee.

2. Your content
You may paste URLs or use images/videos from your device. We do not store your media beyond what is needed to show your history on this device.

3. Accuracy
Detection is based on current models and may not be 100% accurate. Do not rely solely on this tool for critical decisions.

4. Acceptance
By tapping "I Accept" you agree to these terms and to use the app responsibly.

Last updated: 2026.`;

export function OnboardingScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'Onboarding'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;

  const [stage, setStage] = useState(0);
  const isTermsStage = stage === 3;

  const handleNext = () => {
    if (isTermsStage) return; // Accept is separate
    if (stage < 2) {
      setStage((s) => s + 1);
    } else {
      setStage(3);
    }
  };

  const handleBack = () => {
    if (stage > 0) setStage((s) => s - 1);
  };

  const handleAccept = async () => {
    await AsyncStorage.setItem(ONBOARDING_COMPLETED_KEY, 'true');
    navigation.replace('Auth');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.dots, { paddingTop: insets.top + spacing.lg }]}>
        {[0, 1, 2, 3].map((i) => (
          <View
            key={i}
            style={[
              styles.dot,
              {
                backgroundColor: i === stage ? colors.primary : colors.border,
                width: i === stage ? 20 : 8,
              },
            ]}
          />
        ))}
      </View>

      <View style={styles.content}>
        {!isTermsStage && stage < STAGES.length && (
          <Animated.View
            key={stage}
            entering={FadeIn.duration(280)}
            exiting={FadeOut.duration(200)}
            style={[styles.stageCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <View style={[styles.iconWrap, { backgroundColor: colors.primary + '18' }]}>
              <Ionicons name={STAGES[stage].icon} size={40} color={colors.primary} />
            </View>
            <Text
              style={[
                styles.stageTitle,
                { color: colors.text, fontFamily: fontFamily.headingBold },
              ]}
            >
              {STAGES[stage].title}
            </Text>
            <Text
              style={[
                styles.stageBody,
                { color: colors.textSecondary, fontFamily: fontFamily.body },
              ]}
            >
              {STAGES[stage].body}
            </Text>
          </Animated.View>
        )}

        {isTermsStage && (
          <Animated.View
            key="terms"
            entering={FadeIn.duration(280)}
            style={[styles.termsCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <Text
              style={[
                styles.termsTitle,
                { color: colors.text, fontFamily: fontFamily.headingBold },
              ]}
            >
              Terms & conditions
            </Text>
            <ScrollView
              style={styles.termsScroll}
              contentContainerStyle={styles.termsScrollContent}
              showsVerticalScrollIndicator={true}
            >
              <Text
                style={[
                  styles.termsBody,
                  { color: colors.textSecondary, fontFamily: fontFamily.body },
                ]}
              >
                {TERMS_TEXT}
              </Text>
            </ScrollView>
            <Button
              title="I Accept"
              onPress={handleAccept}
              fullWidth
              style={styles.acceptButton}
            />
          </Animated.View>
        )}
      </View>

      {!isTermsStage && (
        <View
          style={[
            styles.footer,
            {
              paddingBottom: insets.bottom + spacing.xl,
              paddingHorizontal: spacing.base,
            },
          ]}
        >
          <View style={styles.footerRow}>
            {stage > 0 ? (
              <Pressable
                onPress={handleBack}
                style={({ pressed }) => [
                  styles.backBtn,
                  { borderColor: colors.border },
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
                <Text style={[styles.backBtnText, { color: colors.text, fontFamily: fontFamily.body }]}>
                  Back
                </Text>
              </Pressable>
            ) : (
              <View style={styles.backBtnPlaceholder} />
            )}
            <Pressable
              onPress={handleNext}
              style={({ pressed }) => [
                styles.nextBtn,
                { backgroundColor: colors.primary },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.nextBtnText, { color: colors.textInverse, fontFamily: fontFamily.body, fontWeight: fontWeight.semibold }]}>
                {stage === 2 ? 'Continue' : 'Next'}
              </Text>
              <Ionicons name="chevron-forward" size={20} color={colors.textInverse} />
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xl,
  },
  dot: {
    height: 8,
    borderRadius: 4,
  },
  content: {
    flex: 1,
    paddingHorizontal: spacing.base,
  },
  stageCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: spacing.xxl,
    alignItems: 'center',
  },
  iconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xl,
  },
  stageTitle: {
    fontSize: fontSize.xl,
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  stageBody: {
    fontSize: fontSize.base,
    lineHeight: 24,
    textAlign: 'center',
  },
  termsCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: spacing.xl,
    flex: 1,
    minHeight: 320,
  },
  termsTitle: {
    fontSize: fontSize.lg,
    marginBottom: spacing.base,
  },
  termsScroll: {
    flex: 1,
    maxHeight: 280,
  },
  termsScrollContent: {
    paddingBottom: spacing.xl,
  },
  termsBody: {
    fontSize: fontSize.sm,
    lineHeight: 22,
  },
  acceptButton: {
    marginTop: spacing.base,
  },
  footer: {},
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.base,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.base,
    borderRadius: 12,
    borderWidth: 1,
  },
  backBtnPlaceholder: { flex: 1 },
  backBtnText: { fontSize: fontSize.base },
  nextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: 12,
  },
  nextBtnText: { fontSize: fontSize.base },
  pressed: { opacity: 0.85 },
});
