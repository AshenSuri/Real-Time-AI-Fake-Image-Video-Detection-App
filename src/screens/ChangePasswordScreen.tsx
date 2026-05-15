/**
 * ChangePasswordScreen: form to update password — current, new, confirm.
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
  Pressable,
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
import { changeLocalPassword } from '../database/auth';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainStackParamList } from '../navigation/MainStack';

export function ChangePasswordScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'ChangePassword'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { showConfirm } = useConfirmModal();
  const { colors, fontFamily } = theme;

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);

  const goBack = () => navigation.goBack();

  const handleSubmit = async () => {
    Keyboard.dismiss();
    const cur = currentPassword.trim();
    const newP = newPassword.trim();
    const conf = confirmPassword.trim();

    if (!cur) {
      showConfirm({ title: 'Required', message: 'Please enter your current password.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (!newP) {
      showConfirm({ title: 'Required', message: 'Please enter a new password.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (newP.length < 8) {
      showConfirm({ title: 'Invalid', message: 'New password must be at least 8 characters.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (newP !== conf) {
      showConfirm({ title: 'Mismatch', message: 'New password and confirmation do not match.', buttons: [{ text: 'OK' }] });
      return;
    }

    setLoading(true);
    try {
      await changeLocalPassword(cur, newP);
      showConfirm({
        title: 'Password updated',
        message: 'Your password has been changed successfully.',
        buttons: [{ text: 'OK', onPress: goBack }],
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not update password.';
      showConfirm({ title: 'Error', message: msg, buttons: [{ text: 'OK' }] });
    } finally {
      setLoading(false);
    }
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
      <Header title="Change password" showBack onBack={goBack} />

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
          <Card variant="outlined" padding="base" style={styles.card}>
            <Text
              style={[
                styles.label,
                { color: colors.textSecondary, fontFamily: fontFamily.body },
              ]}
            >
              Current password
            </Text>
            <View style={[styles.inputWrap, inputWrapStyle]} pointerEvents="box-none">
              <TextInput
                value={currentPassword}
                onChangeText={setCurrentPassword}
                placeholder="Enter current password"
                placeholderTextColor={colors.textTertiary}
                style={[styles.input, inputStyle]}
                secureTextEntry={!showCurrent}
                autoCapitalize="none"
                autoCorrect={false}
                editable
              />
                <Pressable
                  onPress={() => setShowCurrent((v) => !v)}
                  style={({ pressed }) => [styles.eyeBtn, pressed && styles.eyeBtnPressed]}
                  hitSlop={8}
                >
                  <Ionicons
                    name={showCurrent ? 'eye-off-outline' : 'eye-outline'}
                    size={22}
                    color={colors.textTertiary}
                  />
                </Pressable>
              </View>
              <Pressable
                onPress={() => navigation.navigate('ForgotPassword')}
                style={({ pressed }) => [styles.forgotLink, pressed && styles.forgotLinkPressed]}
              >
                <Text
                  style={[
                    styles.forgotLinkText,
                    { color: colors.primary, fontFamily: fontFamily.body },
                  ]}
                >
                  Forgot password?
                </Text>
              </Pressable>

              <Text
                style={[
                  styles.label,
                  { color: colors.textSecondary, fontFamily: fontFamily.body },
                ]}
              >
                New password
              </Text>
              <View style={[styles.inputWrap, inputWrapStyle]} pointerEvents="box-none">
                <TextInput
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="At least 8 characters"
                  placeholderTextColor={colors.textTertiary}
                  style={[styles.input, inputStyle]}
                  secureTextEntry={!showNew}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable
                />
                <Pressable
                  onPress={() => setShowNew((v) => !v)}
                  style={({ pressed }) => [styles.eyeBtn, pressed && styles.eyeBtnPressed]}
                  hitSlop={8}
                >
                  <Ionicons
                    name={showNew ? 'eye-off-outline' : 'eye-outline'}
                    size={22}
                    color={colors.textTertiary}
                  />
                </Pressable>
              </View>

              <Text
                style={[
                  styles.label,
                  { color: colors.textSecondary, fontFamily: fontFamily.body },
                ]}
              >
                Confirm new password
              </Text>
              <View style={[styles.inputWrap, inputWrapStyle]} pointerEvents="box-none">
                <TextInput
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Re-enter new password"
                  placeholderTextColor={colors.textTertiary}
                  style={[styles.input, inputStyle]}
                  secureTextEntry={!showConfirmPwd}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable
                />
                <Pressable
                  onPress={() => setShowConfirmPwd((v) => !v)}
                  style={({ pressed }) => [styles.eyeBtn, pressed && styles.eyeBtnPressed]}
                  hitSlop={8}
                >
                  <Ionicons
                    name={showConfirmPwd ? 'eye-off-outline' : 'eye-outline'}
                    size={22}
                    color={colors.textTertiary}
                  />
                </Pressable>
              </View>

              <Button
                title="Update password"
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
  card: { marginBottom: spacing.lg },
  label: {
    fontSize: fontSize.sm,
    marginBottom: spacing.xs,
    marginTop: spacing.sm,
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
  eyeBtn: {
    padding: spacing.xs,
    justifyContent: 'center',
    alignItems: 'center',
  },
  eyeBtnPressed: { opacity: 0.7 },
  forgotLink: {
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  forgotLinkPressed: { opacity: 0.7 },
  forgotLinkText: { fontSize: fontSize.sm },
  submitBtn: { marginTop: spacing.xl },
});
