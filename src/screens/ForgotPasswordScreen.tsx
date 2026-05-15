/**
 * ForgotPasswordScreen: enter email to receive a password reset link.
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { Header } from '../components/Header';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { useTheme } from '../context/ThemeContext';
import { useConfirmModal } from '../context/ConfirmModalContext';
import { spacing, fontSize } from '../theme';
import type { MainStackParamList } from '../navigation/MainStack';

export function ForgotPasswordScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'ForgotPassword'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { showConfirm } = useConfirmModal();
  const { colors, fontFamily } = theme;

  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);

  const goBack = () => navigation.goBack();

  const handleSubmit = () => {
    Keyboard.dismiss();
    const trimmed = email.trim();
    if (!trimmed) {
      showConfirm({ title: 'Required', message: 'Please enter your email address.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      showConfirm({ title: 'Invalid email', message: 'Please enter a valid email address.', buttons: [{ text: 'OK' }] });
      return;
    }

    setLoading(true);
    // TODO: call auth API to send reset link
    setTimeout(() => {
      setLoading(false);
      showConfirm({
        title: 'Check your email',
        message: "If an account exists for this email, we've sent a password reset link.",
        buttons: [{ text: 'OK', onPress: goBack }],
      });
    }, 800);
  };

  const inputWrapStyle = {
    borderColor: colors.border,
    backgroundColor: colors.background,
  };
  const inputStyle = {
    color: colors.text,
    fontFamily: fontFamily.body,
    fontSize: fontSize.base,
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header title="Forgot password" showBack onBack={goBack} />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xxl }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="on-drag"
        >
          <Text
            style={[
              styles.hint,
              { color: colors.textSecondary, fontFamily: fontFamily.body },
            ]}
          >
            Enter the email associated with your account and we'll send you a link to reset your password.
          </Text>

          <Card variant="outlined" padding="base" style={styles.card}>
            <Text
              style={[
                styles.label,
                { color: colors.textSecondary, fontFamily: fontFamily.body },
              ]}
            >
              Email
            </Text>
            <View style={[styles.inputWrap, inputWrapStyle]} pointerEvents="box-none">
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={colors.textTertiary}
                style={[styles.input, inputStyle]}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                editable
              />
                <Ionicons name="mail-outline" size={20} color={colors.textTertiary} />
              </View>

              <Button
                title="Send reset link"
                onPress={handleSubmit}
                loading={loading}
                fullWidth
                style={styles.submitBtn}
              />
            </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: spacing.base, paddingTop: spacing.lg },
  hint: {
    fontSize: fontSize.sm,
    lineHeight: 20,
    marginBottom: spacing.lg,
  },
  card: { marginBottom: spacing.lg },
  label: {
    fontSize: fontSize.sm,
    marginBottom: spacing.xs,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: spacing.base,
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    paddingVertical: spacing.base,
    borderWidth: 0,
  },
  submitBtn: { marginTop: spacing.xl },
});
