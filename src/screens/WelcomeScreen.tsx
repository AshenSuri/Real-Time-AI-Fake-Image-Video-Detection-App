/**
 * WelcomeScreen: full-screen welcome after Continue with Google.
 * "Welcome to Delulu" types out with Lobster font, then Get started → Main.
 */

import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Animated, {
  FadeIn,
  useAnimatedStyle,
  withTiming,
  withRepeat,
  useSharedValue,
  Easing,
} from 'react-native-reanimated';
import { useTheme } from '../context/ThemeContext';
import { Button } from '../components/Button';
import { spacing, fontSize } from '../theme';
import type { RootStackParamList } from '../navigation/RootNavigator';

const FULL_TEXT = 'Welcome to Delulu';
const TYPING_MS = 72;
const CURSOR_BLINK_MS = 520;
const easeOut = Easing.bezier(0.25, 0.1, 0.25, 1);

export function WelcomeScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'Welcome'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;

  const [displayedLength, setDisplayedLength] = useState(0);
  const [typingDone, setTypingDone] = useState(false);
  const cursorOpacity = useSharedValue(1);

  // Smooth typing: consistent interval
  useEffect(() => {
    if (displayedLength >= FULL_TEXT.length) {
      setTypingDone(true);
      return;
    }
    const t = setTimeout(() => setDisplayedLength((n) => n + 1), TYPING_MS);
    return () => clearTimeout(t);
  }, [displayedLength]);

  // Smooth blinking cursor (infinite fade in/out)
  useEffect(() => {
    if (typingDone) {
      cursorOpacity.value = withTiming(0, { duration: 180, easing: easeOut });
      return;
    }
    cursorOpacity.value = withRepeat(
      withTiming(0.35, { duration: CURSOR_BLINK_MS / 2, easing: easeOut }),
      -1,
      true
    );
  }, [typingDone, cursorOpacity]);

  const cursorStyle = useAnimatedStyle(() => ({
    opacity: cursorOpacity.value,
  }));

  const displayedText = FULL_TEXT.slice(0, displayedLength);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.center, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.titleRow}>
          <Text
            style={[
              styles.title,
              { color: colors.text },
            ]}
          >
            {displayedText}
          </Text>
          {!typingDone && (
            <Animated.View style={[styles.cursor, { backgroundColor: colors.primary }, cursorStyle]} />
          )}
        </View>

        {typingDone && (
          <Animated.View
            entering={FadeIn.duration(600).delay(180)}
            style={styles.bottomBlock}
          >
            <Text style={[styles.subtitle, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
              You're in. Start detecting AI-generated content and keep your feed real.
            </Text>
            <Button
              title="Get started"
              onPress={() => navigation.replace('Main')}
              fullWidth
              style={styles.btn}
            />
          </Animated.View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xxl,
  },
  title: {
    fontFamily: 'Lobster_400Regular',
    fontSize: 38,
  },
  cursor: {
    width: 3,
    height: 42,
    marginLeft: 2,
    borderRadius: 1,
  },
  bottomBlock: {
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    gap: spacing.xl,
  },
  subtitle: {
    fontSize: fontSize.base,
    textAlign: 'center',
    lineHeight: 22,
  },
  btn: {
    width: '100%',
  },
});
