/**
 * AuthScreen: Sign In / Sign Up with minimal, modern, professional UI.
 * Shown after onboarding; on success navigates to Permission then Main.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  Pressable,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
  LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  FadeInDown,
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  interpolate,
} from 'react-native-reanimated';
import { useTheme } from '../context/ThemeContext';
import { useProfile } from '../context/ProfileContext';
import { useConfirmModal } from '../context/ConfirmModalContext';
import { loginUser, registerUser } from '../database/auth';
import { AuthGoogleButton } from '../auth/AuthGoogleButton';
import { Button } from '../components/Button';
import { spacing, fontSize, fontWeight } from '../theme';
import type { RootStackParamList } from '../navigation/RootNavigator';

type AuthMode = 'signin' | 'signup';

export function AuthScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'Auth'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { setPersonalDetails } = useProfile();
  const { showConfirm } = useConfirmModal();
  const { colors, fontFamily } = theme;

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [hidePassword, setHidePassword] = useState(true);
  const [hideConfirm, setHideConfirm] = useState(true);

  const isSignIn = mode === 'signin';
  const togglePosition = useSharedValue(0);
  const toggleWidth = useSharedValue(0);

  const onToggleLayout = (e: LayoutChangeEvent) => {
    const { width } = e.nativeEvent.layout;
    if (width > 0) toggleWidth.value = width;
  };

  const setModeWithAnimation = (next: AuthMode) => {
    if (next === mode) return;
    setMode(next);
    togglePosition.value = withSpring(next === 'signup' ? 1 : 0, {
      damping: 22,
      stiffness: 280,
    });
  };

  const pillAnimatedStyle = useAnimatedStyle(() => {
    const w = toggleWidth.value;
    const padding = 4;
    const segmentWidth = w > padding ? (w - padding) / 2 : 0;
    const translateX = interpolate(togglePosition.value, [0, 1], [0, segmentWidth]);
    return {
      width: segmentWidth,
      transform: [{ translateX }],
    };
  });

  const handleSubmit = async () => {
    Keyboard.dismiss();
    const trimmedEmail = email.trim();
    const trimmedName = name.trim();

    if (!trimmedEmail) {
      showConfirm({ title: 'Required', message: 'Please enter your email.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      showConfirm({ title: 'Invalid email', message: 'Please enter a valid email address.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (!password || password.length < 6) {
      showConfirm({ title: 'Password required', message: 'Password must be at least 6 characters.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (!isSignIn) {
      if (!trimmedName) {
        showConfirm({ title: 'Required', message: 'Please enter your name.', buttons: [{ text: 'OK' }] });
        return;
      }
      if (password !== confirmPassword) {
        showConfirm({ title: 'Passwords don\'t match', message: 'Please make sure both passwords match.', buttons: [{ text: 'OK' }] });
        return;
      }
    }

    setLoading(true);
    try {
      if (isSignIn) {
        const user = await loginUser({ email: trimmedEmail, password });
        setPersonalDetails({ name: user.name, email: user.email, phone: user.phone });
      } else {
        const user = await registerUser({
          email: trimmedEmail,
          password,
          name: trimmedName,
        });
        setPersonalDetails({ name: user.name, email: user.email, phone: user.phone });
      }
      navigation.replace('Permission');
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Something went wrong.';
      showConfirm({
        title: isSignIn ? 'Sign in failed' : 'Sign up failed',
        message: msg,
        buttons: [{ text: 'OK' }],
      });
    } finally {
      setLoading(false);
    }
  };

  const canSubmit =
    email.trim().length > 0 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) &&
    password.length >= 6 &&
    (isSignIn || (name.trim().length > 0 && password === confirmPassword));

  const inputBase = {
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={0}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: insets.top + spacing.sm,
            paddingBottom: insets.bottom + spacing.xxl,
            paddingHorizontal: spacing.xl,
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Animated.View entering={FadeInDown.duration(400).delay(100)} style={styles.header}>
          <Text
            style={[
              styles.logo,
              { color: colors.text, fontFamily: 'Lobster_400Regular' },
            ]}
          >
            Delulu
          </Text>
        </Animated.View>

        <View style={styles.formCenterWrap}>
        <View style={styles.centerBlock}>
        <Animated.View
          entering={FadeInDown.duration(400).delay(200)}
          style={[styles.toggleTrack, { borderColor: colors.border }]}
          onLayout={onToggleLayout}
        >
          <Animated.View
            style={[
              styles.togglePill,
              { backgroundColor: colors.primary },
              pillAnimatedStyle,
            ]}
          />
          <View style={styles.toggleLabels}>
            <Pressable
              onPress={() => setModeWithAnimation('signin')}
              style={styles.toggleSegment}
            >
              <Text
                style={[
                  styles.tabText,
                  { fontFamily: fontFamily.body, fontWeight: fontWeight.semibold },
                  isSignIn ? { color: colors.textInverse } : { color: colors.textSecondary },
                ]}
              >
                Sign in
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setModeWithAnimation('signup')}
              style={styles.toggleSegment}
            >
              <Text
                style={[
                  styles.tabText,
                  { fontFamily: fontFamily.body, fontWeight: fontWeight.semibold },
                  !isSignIn ? { color: colors.textInverse } : { color: colors.textSecondary },
                ]}
              >
                Sign up
              </Text>
            </Pressable>
          </View>
        </Animated.View>

        <Animated.View entering={FadeInDown.duration(400).delay(280)} style={styles.form}>
          {!isSignIn && (
            <View style={[styles.inputWrap, { ...inputBase, borderColor: colors.border }]}>
              <Ionicons name="person-outline" size={20} color={colors.textTertiary} />
              <TextInput
                placeholder="Full name"
                placeholderTextColor={colors.textTertiary}
                value={name}
                onChangeText={setName}
                style={[styles.input, { color: colors.text, fontFamily: fontFamily.body }]}
                autoCapitalize="words"
                autoCorrect={false}
              />
            </View>
          )}

          <View style={[styles.inputWrap, { ...inputBase, borderColor: colors.border }]}>
            <Ionicons name="mail-outline" size={20} color={colors.textTertiary} />
            <TextInput
              placeholder="Email"
              placeholderTextColor={colors.textTertiary}
              value={email}
              onChangeText={setEmail}
              style={[styles.input, { color: colors.text, fontFamily: fontFamily.body }]}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <View style={[styles.inputWrap, { ...inputBase, borderColor: colors.border }]}>
            <Ionicons name="lock-closed-outline" size={20} color={colors.textTertiary} />
            <TextInput
              placeholder="Password (min 6 characters)"
              placeholderTextColor={colors.textTertiary}
              value={password}
              onChangeText={setPassword}
              style={[styles.input, { color: colors.text, fontFamily: fontFamily.body }]}
              secureTextEntry={hidePassword}
              autoCapitalize="none"
            />
            <Pressable
              onPress={() => setHidePassword((h) => !h)}
              hitSlop={12}
              style={styles.eyeBtn}
            >
              <Ionicons
                name={hidePassword ? 'eye-outline' : 'eye-off-outline'}
                size={20}
                color={colors.textTertiary}
              />
            </Pressable>
          </View>

          {!isSignIn && (
            <View style={[styles.inputWrap, { ...inputBase, borderColor: colors.border }]}>
              <Ionicons name="lock-closed-outline" size={20} color={colors.textTertiary} />
              <TextInput
                placeholder="Confirm password"
                placeholderTextColor={colors.textTertiary}
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                style={[styles.input, { color: colors.text, fontFamily: fontFamily.body }]}
                secureTextEntry={hideConfirm}
                autoCapitalize="none"
              />
              <Pressable
                onPress={() => setHideConfirm((h) => !h)}
                hitSlop={12}
                style={styles.eyeBtn}
              >
                <Ionicons
                  name={hideConfirm ? 'eye-outline' : 'eye-off-outline'}
                  size={20}
                  color={colors.textTertiary}
                />
              </Pressable>
            </View>
          )}

          {isSignIn && (
            <Pressable
              onPress={() =>
                showConfirm({
                  title: 'Forgot password?',
                  message: 'You can reset your password from Profile → Change password or the login flow.',
                  buttons: [{ text: 'OK' }],
                })
              }
              style={styles.forgotWrap}
            >
              <Text style={[styles.forgotText, { color: colors.primary, fontFamily: fontFamily.body }]}>
                Forgot password?
              </Text>
            </Pressable>
          )}
        </Animated.View>

        <View style={[styles.submitFooter, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Button
            title={isSignIn ? 'Sign in' : 'Create account'}
            onPress={handleSubmit}
            loading={loading}
            disabled={!canSubmit}
            fullWidth
          />
          <Text style={[styles.orDivider, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
            or
          </Text>
          <AuthGoogleButton
            theme={{ border: colors.border, surface: colors.surface, text: colors.text }}
            fontFamilyBody={fontFamily.body}
            disabled={loading}
            onAuthenticated={(user) => {
              setPersonalDetails({ name: user.name, email: user.email, phone: user.phone });
              navigation.replace('Permission');
            }}
            showAlert={(title, message) =>
              showConfirm({
                title,
                message,
                buttons: [{ text: 'OK' }],
              })
            }
          />
        </View>
        </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: {
    flexGrow: 1,
    alignItems: 'center',
  },
  header: {
    width: '100%',
    alignItems: 'center',
    marginBottom: spacing.xxl,
  },
  formCenterWrap: {
    flex: 1,
    width: '100%',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  centerBlock: {
    flex: 1,
    width: '100%',
    maxWidth: 400,
    alignSelf: 'center',
    justifyContent: 'space-between',
  },
  logo: {
    fontSize: 42,
  },
  toggleTrack: {
    flexDirection: 'row',
    height: 48,
    borderRadius: 14,
    borderWidth: 1.5,
    marginBottom: spacing.xl,
    position: 'relative',
    overflow: 'hidden',
    padding: 2,
  },
  togglePill: {
    position: 'absolute',
    left: 2,
    top: 2,
    bottom: 2,
    borderRadius: 12,
  },
  toggleLabels: {
    flexDirection: 'row',
    flex: 1,
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  toggleSegment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: {
    fontSize: fontSize.base,
  },
  form: {
    gap: spacing.base,
    flex: 1,
  },
  submitFooter: {
    width: '100%',
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  orDivider: {
    fontSize: fontSize.lg,
    textAlign: 'center',
  },
  submitBtn: { marginTop: 0 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: spacing.base,
    gap: spacing.md,
    minHeight: 52,
  },
  input: {
    flex: 1,
    fontSize: fontSize.base,
    paddingVertical: spacing.md,
  },
  eyeBtn: {
    padding: spacing.xs,
  },
  forgotWrap: {
    alignSelf: 'flex-end',
    paddingVertical: spacing.xs,
  },
  forgotText: {
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
  },
});
