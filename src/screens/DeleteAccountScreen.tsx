/**
 * DeleteAccountScreen: confirm account deletion with password and destructive action.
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
import { DEFAULT_PERSONAL_DETAILS, useProfile } from '../context/ProfileContext';
import { useConfirmModal } from '../context/ConfirmModalContext';
import { deleteLocalAccount } from '../database/auth';
import { resetNavigationToAuth } from '../navigation/resetToAuth';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainStackParamList } from '../navigation/MainStack';

export function DeleteAccountScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'DeleteAccount'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { setPersonalDetails } = useProfile();
  const { showConfirm } = useConfirmModal();
  const { colors, fontFamily } = theme;

  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const goBack = () => navigation.goBack();

  const handleDelete = async () => {
    Keyboard.dismiss();
    const pwd = password.trim();
    if (!pwd) {
      showConfirm({ title: 'Required', message: 'Please enter your password to confirm.', buttons: [{ text: 'OK' }] });
      return;
    }

    setLoading(true);
    try {
      await deleteLocalAccount(pwd);
      setPersonalDetails(DEFAULT_PERSONAL_DETAILS);
      showConfirm({
        title: 'Account deleted',
        message: 'Your local account and session have been removed from this device.',
        buttons: [
          {
            text: 'OK',
            onPress: () => resetNavigationToAuth(navigation),
          },
        ],
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not delete account.';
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
      <Header title="Delete account" showBack onBack={goBack} />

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
          <View style={[styles.warningBanner, { backgroundColor: colors.error + '18', borderColor: colors.error + '40' }]}>
            <Ionicons name="warning-outline" size={24} color={colors.error} />
            <Text
              style={[
                styles.warningText,
                { color: colors.text, fontFamily: fontFamily.body },
              ]}
            >
              This action cannot be undone. All your data and detection history will be permanently removed.
            </Text>
          </View>

          <Card variant="outlined" padding="base" style={styles.card}>
            <Text
              style={[
                styles.label,
                { color: colors.textSecondary, fontFamily: fontFamily.body },
              ]}
            >
              Enter your password to confirm
            </Text>
            <View style={[styles.inputWrap, inputWrapStyle]} pointerEvents="box-none">
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Your password"
                placeholderTextColor={colors.textTertiary}
                style={[styles.input, inputStyle]}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                editable
              />
              <Ionicons name="lock-closed-outline" size={20} color={colors.textTertiary} />
            </View>

            <Button
              title="Delete my account"
              onPress={handleDelete}
              loading={loading}
              fullWidth
              style={[styles.deleteBtn, { backgroundColor: colors.error }]}
              textStyle={{ color: colors.textInverse }}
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
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.base,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: spacing.lg,
  },
  warningText: {
    flex: 1,
    fontSize: fontSize.sm,
    lineHeight: 20,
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
  deleteBtn: { marginTop: spacing.xl },
});
