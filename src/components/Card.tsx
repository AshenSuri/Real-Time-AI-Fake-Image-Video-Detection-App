/**
 * Card: reusable surface with optional glassmorphism, padding, and shadow.
 * Used for status cards, permission cards, and content sections.
 */

import React from 'react';
import { View, StyleSheet, ViewStyle, Pressable } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { spacing } from '../theme';

type CardVariant = 'elevated' | 'outlined' | 'glass';

type CardProps = {
  children: React.ReactNode;
  variant?: CardVariant;
  padding?: keyof typeof spacing;
  onPress?: () => void;
  style?: ViewStyle;
};

export function Card({
  children,
  variant = 'elevated',
  padding = 'base',
  onPress,
  style,
}: CardProps) {
  const { theme } = useTheme();
  const { colors, shadows } = theme;
  const isGlass = variant === 'glass';

  const cardStyle: ViewStyle = {
    backgroundColor: isGlass ? colors.glass : colors.surface,
    borderRadius: 16,
    padding: spacing[padding],
    borderWidth: variant === 'outlined' ? 1 : 0,
    borderColor: isGlass ? colors.glassBorder : colors.border,
    ...(variant === 'elevated' && shadows.md),
  };

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [cardStyle, pressed && styles.pressed, style]}
        android_ripple={variant !== 'glass' ? { color: colors.overlay } : undefined}
      >
        {children}
      </Pressable>
    );
  }

  return <View style={[cardStyle, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.92 },
});
