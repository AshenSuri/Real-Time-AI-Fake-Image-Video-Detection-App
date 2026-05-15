/**
 * SplashScreen: "Delulu" text logo (Instagram-style font), brightness pulse animation.
 * After delay, checks onboarding completion and navigates to Onboarding or Permission.
 */

import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../context/ThemeContext';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { ONBOARDING_COMPLETED_KEY } from './OnboardingScreen';
import { initializeDatabase } from '../database/db';
import { getLoggedInUser } from '../database/auth';

type SplashScreenProps = {
  onFinish: () => void;
};

export function SplashScreen({ onFinish }: SplashScreenProps) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'Splash'>>();
  const { theme } = useTheme();
  const { colors } = theme;

  const brightness = useSharedValue(0.88);

  useEffect(() => {
    brightness.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 800 }),
        withTiming(0.88, { duration: 800 })
      ),
      -1,
      true
    );

    const goNext = async () => {
      onFinish();
      try {
        await initializeDatabase();
        const completed = await AsyncStorage.getItem(ONBOARDING_COMPLETED_KEY);
        if (completed !== 'true') {
          navigation.replace('Onboarding');
          return;
        }
        const user = await getLoggedInUser();
        if (user) {
          navigation.replace('Main');
          return;
        }
        navigation.replace('Auth');
      } catch {
        navigation.replace('Onboarding');
      }
    };

    const t = setTimeout(goNext, 2200);
    return () => clearTimeout(t);
  }, [navigation, onFinish]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: brightness.value,
  }));

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Animated.Text
        style={[
          styles.logo,
          { color: colors.text },
          animatedStyle,
        ]}
      >
        Delulu
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    fontFamily: 'Lobster_400Regular',
    fontSize: 52,
  },
});
