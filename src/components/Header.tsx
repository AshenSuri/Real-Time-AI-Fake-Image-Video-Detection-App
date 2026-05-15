/**
 * Header: screen title and optional back/action buttons.
 * Consistent bar across main screens.
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { spacing, fontSize, fontWeight } from '../theme';

type HeaderProps = {
  title: string;
  subtitle?: string;
  /** Centered content above the title (e.g. status icons). */
  titleAccessory?: React.ReactNode;
  /** Optional font for the title (e.g. Lobster for Instagram-style). */
  titleFontFamily?: string;
  showBack?: boolean;
  onBack?: () => void;
  /** Optional left-side action (e.g. add button). Ignored when showBack is true. */
  leftAction?: {
    icon?: keyof typeof Ionicons.glyphMap;
    onPress: () => void;
  };
  rightAction?: {
    icon?: keyof typeof Ionicons.glyphMap;
    avatar?: boolean;
    onPress: () => void;
  };
  style?: ViewStyle;
};

export function Header({
  title,
  subtitle,
  titleAccessory,
  titleFontFamily,
  showBack,
  onBack,
  leftAction,
  rightAction,
  style,
}: HeaderProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { colors, fontFamily } = theme;

  const leftContent = showBack && onBack ? (
    <Pressable onPress={onBack} style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]} hitSlop={12}>
      <Ionicons name="chevron-back" size={28} color={colors.text} />
    </Pressable>
  ) : leftAction ? (
    <Pressable onPress={leftAction.onPress} style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]} hitSlop={12}>
      <Ionicons name={leftAction.icon ?? 'add'} size={28} color={colors.text} />
    </Pressable>
  ) : (
    <View style={styles.placeholder} />
  );

  return (
    <View style={[styles.wrapper, { paddingTop: insets.top + spacing.sm, paddingBottom: spacing.base }, style]}>
      <View style={styles.row}>
        {leftContent}
        <View style={styles.titleWrap}>
          {titleAccessory ? <View style={styles.titleAccessory}>{titleAccessory}</View> : null}
          <Text
            style={[
              styles.title,
              {
                color: colors.text,
                fontFamily: titleFontFamily ?? fontFamily.headingBold,
                fontSize: fontSize.xl,
              },
            ]}
            numberOfLines={1}
          >
            {title}
          </Text>
          {subtitle && (
            <Text
              style={[
                styles.subtitle,
                {
                  color: colors.textSecondary,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.sm,
                },
              ]}
              numberOfLines={1}
            >
              {subtitle}
            </Text>
          )}
        </View>
        {rightAction ? (
          <Pressable
            onPress={rightAction.onPress}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            hitSlop={12}
          >
            {rightAction.avatar ? (
              <View style={[styles.avatar, { backgroundColor: colors.primary + '30' }]}>
                <Ionicons name="person" size={20} color={colors.primary} />
              </View>
            ) : (
              rightAction.icon && (
                <Ionicons name={rightAction.icon} size={24} color={colors.text} />
              )
            )}
          </Pressable>
        ) : (
          <View style={styles.placeholder} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: spacing.base,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholder: { width: 44, height: 44 },
  titleWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  titleAccessory: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  title: {},
  subtitle: { marginTop: 2 },
  pressed: { opacity: 0.7 },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
