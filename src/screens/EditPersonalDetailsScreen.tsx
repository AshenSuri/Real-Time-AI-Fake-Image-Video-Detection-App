/**
 * EditPersonalDetailsScreen: form to edit name, email, phone.
 */

import React, { useState, useEffect } from 'react';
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
import { useProfile } from '../context/ProfileContext';
import { useConfirmModal } from '../context/ConfirmModalContext';
import { updateLocalUserProfile } from '../database/auth';
import { spacing, fontSize } from '../theme';
import type { MainStackParamList } from '../navigation/MainStack';

export function EditPersonalDetailsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'EditPersonalDetails'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { personalDetails, setPersonalDetails } = useProfile();
  const { showConfirm } = useConfirmModal();
  const { colors, fontFamily } = theme;

  const [name, setName] = useState(personalDetails.name);
  const [email, setEmail] = useState(personalDetails.email);
  const [phone, setPhone] = useState(personalDetails.phone);

  useEffect(() => {
    setName(personalDetails.name);
    setEmail(personalDetails.email);
    setPhone(personalDetails.phone);
  }, [personalDetails.name, personalDetails.email, personalDetails.phone]);

  const goBack = () => navigation.goBack();

  const handleSave = async () => {
    Keyboard.dismiss();
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim();

    if (!trimmedName) {
      showConfirm({ title: 'Required', message: 'Please enter your name.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (!trimmedEmail) {
      showConfirm({ title: 'Required', message: 'Please enter your email.', buttons: [{ text: 'OK' }] });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      showConfirm({ title: 'Invalid email', message: 'Please enter a valid email address.', buttons: [{ text: 'OK' }] });
      return;
    }

    try {
      await updateLocalUserProfile({
        name: trimmedName,
        email: trimmedEmail,
        phone: trimmedPhone,
      });
      setPersonalDetails({
        name: trimmedName,
        email: trimmedEmail,
        phone: trimmedPhone,
      });
      showConfirm({
        title: 'Saved',
        message: 'Your personal details have been updated.',
        buttons: [{ text: 'OK', onPress: goBack }],
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not save details.';
      showConfirm({ title: 'Error', message: msg, buttons: [{ text: 'OK' }] });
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
      <Header title="Edit personal details" showBack onBack={goBack} />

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
            <Text style={[styles.label, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
              Name
            </Text>
            <View style={[styles.inputWrap, inputWrapStyle]} pointerEvents="box-none">
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Your name"
                placeholderTextColor={colors.textTertiary}
                style={[styles.input, inputStyle]}
                autoCapitalize="words"
                editable
              />
                <Ionicons name="person-outline" size={20} color={colors.textTertiary} />
              </View>

              <Text style={[styles.label, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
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

              <Text style={[styles.label, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
                Phone
              </Text>
              <View style={[styles.inputWrap, inputWrapStyle]} pointerEvents="box-none">
                <TextInput
                  value={phone}
                  onChangeText={setPhone}
                  placeholder="+1 (555) 000-0000"
                  placeholderTextColor={colors.textTertiary}
                  style={[styles.input, inputStyle]}
                  keyboardType="phone-pad"
                  editable
                />
                <Ionicons name="call-outline" size={20} color={colors.textTertiary} />
              </View>

              <Button title="Save" onPress={handleSave} fullWidth style={styles.saveBtn} />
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
  label: { fontSize: fontSize.sm, marginBottom: spacing.xs, marginTop: spacing.sm },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: spacing.base,
    gap: spacing.sm,
  },
  input: { flex: 1, paddingVertical: spacing.base, borderWidth: 0 },
  saveBtn: { marginTop: spacing.xl },
});
