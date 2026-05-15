/**
 * ProfileScreen: minimal, interactive profile page.
 * Avatar, name, personal details card, and account options.
 */

import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { logoutUser } from '../database/auth';
import { resetNavigationToAuth } from '../navigation/resetToAuth';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { Header } from '../components/Header';
import { useTheme } from '../context/ThemeContext';
import { DEFAULT_PERSONAL_DETAILS, useProfile } from '../context/ProfileContext';
import { useConfirmModal } from '../context/ConfirmModalContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainStackParamList } from '../navigation/MainStack';

const PERSONAL_DETAILS_FIELDS = [
  { icon: 'person-outline' as const, label: 'Name', key: 'name' as const },
  { icon: 'mail-outline' as const, label: 'Email', key: 'email' as const },
  { icon: 'call-outline' as const, label: 'Phone', key: 'phone' as const },
] as const;

export function ProfileScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'Profile'>>();
  const insets = useSafeAreaInsets();
  const { theme: appTheme } = useTheme();
  const { personalDetails, setPersonalDetails } = useProfile();
  const { showConfirm } = useConfirmModal();
  const { colors, fontFamily } = appTheme;

  const goBack = () => navigation.goBack();

  const handleEditDetails = () => navigation.navigate('EditPersonalDetails');
  const handleChangePassword = () => navigation.navigate('ChangePassword');
  const handleDeleteAccount = () => navigation.navigate('DeleteAccount');

  const handleLogout = () => {
    showConfirm({
      title: 'Log out',
      message: 'Are you sure you want to log out?',
      buttons: [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log out',
          style: 'destructive',
          onPress: async () => {
            try {
              await logoutUser();
              setPersonalDetails(DEFAULT_PERSONAL_DETAILS);
            } finally {
              resetNavigationToAuth(navigation);
            }
          },
        },
      ],
    });
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header title="Profile" showBack onBack={goBack} />

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + spacing.xxl },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.avatarSection}>
          <Pressable
            style={({ pressed }) => [
              styles.avatarWrap,
              { backgroundColor: colors.primary + '18' },
              pressed && styles.avatarPressed,
            ]}
          >
            <View style={[styles.avatarLarge, { backgroundColor: colors.primary + '25' }]}>
              <Ionicons name="person" size={48} color={colors.primary} />
            </View>
          </Pressable>
          <Text
            style={[
              styles.name,
              {
                color: colors.text,
                fontFamily: fontFamily.headingBold,
                fontSize: fontSize.xl,
              },
            ]}
          >
            {personalDetails.name}
          </Text>
          <Text
            style={[
              styles.subtitle,
              {
                color: colors.textSecondary,
                fontFamily: fontFamily.body,
                fontSize: fontSize.sm,
              },
            ]}
          >
            AI Fake Detection
          </Text>
        </View>

        <View style={[styles.detailsCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text
            style={[
              styles.detailsTitle,
              { color: colors.text, fontFamily: fontFamily.body, fontWeight: fontWeight.semibold },
            ]}
          >
            Personal details
          </Text>
          {PERSONAL_DETAILS_FIELDS.map((item, index) => (
            <View
              key={item.label}
              style={[
                styles.detailRow,
                { borderBottomColor: colors.border },
              ]}
            >
              <Ionicons name={item.icon} size={20} color={colors.primary} />
              <View style={styles.detailContent}>
                <Text
                  style={[
                    styles.detailLabel,
                    { color: colors.textSecondary, fontFamily: fontFamily.body },
                  ]}
                >
                  {item.label}
                </Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: colors.text, fontFamily: fontFamily.body },
                  ]}
                >
                  {personalDetails[item.key]}
                </Text>
              </View>
            </View>
          ))}
          <Pressable
            onPress={handleEditDetails}
            style={({ pressed }) => [
              styles.detailRow,
              styles.detailRowLast,
              { borderTopWidth: 1, borderTopColor: colors.border },
              pressed && styles.optionRowPressed,
            ]}
          >
            <Ionicons name="pencil-outline" size={20} color={colors.primary} />
            <View style={styles.detailContent}>
              <Text
                style={[
                  styles.detailValue,
                  { color: colors.primary, fontFamily: fontFamily.body, fontWeight: fontWeight.medium },
                ]}
              >
                Edit personal details
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
          </Pressable>
        </View>

        <View style={[styles.optionsCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Pressable
            onPress={handleChangePassword}
            style={({ pressed }) => [
              styles.optionRow,
              { borderBottomColor: colors.border },
              pressed && styles.optionRowPressed,
            ]}
          >
            <Ionicons name="key-outline" size={22} color={colors.primary} />
            <Text
              style={[
                styles.optionLabel,
                { color: colors.text, fontFamily: fontFamily.body },
              ]}
            >
              Change password
            </Text>
            <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
          </Pressable>
          <Pressable
            onPress={handleDeleteAccount}
            style={({ pressed }) => [
              styles.optionRow,
              { borderBottomColor: colors.border },
              pressed && styles.optionRowPressed,
            ]}
          >
            <Ionicons name="trash-outline" size={22} color={colors.error} />
            <Text
              style={[
                styles.optionLabel,
                styles.optionLabelDanger,
                { color: colors.error, fontFamily: fontFamily.body },
              ]}
            >
              Delete account
            </Text>
            <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
          </Pressable>
          <Pressable
            onPress={handleLogout}
            style={({ pressed }) => [
              styles.optionRow,
              styles.optionRowLast,
              pressed && styles.optionRowPressed,
            ]}
          >
            <Ionicons name="log-out-outline" size={22} color={colors.primary} />
            <Text
              style={[
                styles.optionLabel,
                { color: colors.primary, fontFamily: fontFamily.body },
              ]}
            >
              Log out
            </Text>
            <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: spacing.base, paddingTop: spacing.lg },
  avatarSection: {
    alignItems: 'center',
    marginBottom: spacing.xxl,
  },
  avatarWrap: {
    padding: spacing.sm,
    borderRadius: 999,
    marginBottom: spacing.base,
  },
  avatarPressed: { opacity: 0.85 },
  avatarLarge: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { marginBottom: spacing.xs },
  subtitle: {},
  detailsCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: spacing.xxl,
  },
  detailsTitle: {
    fontSize: fontSize.base,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.base,
    paddingBottom: spacing.sm,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.base,
    borderBottomWidth: 1,
  },
  detailRowLast: { borderBottomWidth: 0 },
  detailContent: { flex: 1, justifyContent: 'center' },
  detailLabel: {
    fontSize: fontSize.xs,
    marginBottom: 2,
  },
  detailValue: {
    fontSize: fontSize.base,
    fontWeight: fontWeight.medium,
  },
  optionsCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: spacing.xxl,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.base,
    paddingHorizontal: spacing.base,
    borderBottomWidth: 1,
  },
  optionRowLast: { borderBottomWidth: 0 },
  optionRowPressed: { opacity: 0.7 },
  optionLabel: { flex: 1, fontSize: fontSize.base, fontWeight: fontWeight.medium },
  optionLabelDanger: {},
});
