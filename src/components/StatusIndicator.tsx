/**
 * StatusIndicator: dot or badge showing granted/not granted, active/inactive.
 * Used in permission cards and dashboard status.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../context/ThemeContext';
import { spacing, fontSize, fontWeight } from '../theme';

type Status = 'granted' | 'denied' | 'active' | 'inactive' | 'pending';

type StatusIndicatorProps = {
  status: Status;
  label?: string;
  showPulse?: boolean;
  /** Override label text color (e.g. for light-mode inactive state). */
  labelColor?: string;
};

const statusConfig: Record<
  Status,
  { color: string; icon?: string; text: string }
> = {
  granted: { color: 'success', text: 'Granted' },
  denied: { color: 'error', text: 'Not granted' },
  active: { color: 'success', text: 'Active' },
  inactive: { color: 'textTertiary', text: 'Inactive' },
  pending: { color: 'warning', text: 'Pending' },
};

export function StatusIndicator({
  status,
  label,
  showPulse = false,
  labelColor,
}: StatusIndicatorProps) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const opacity = useSharedValue(1);

  const config = statusConfig[status];
  const colorKey = config.color as keyof typeof colors;
  const color = colors[colorKey] ?? colors.textSecondary;

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const dotStyle = useAnimatedStyle(() => ({
    backgroundColor: color,
  }));

  const showPulseStyle = showPulse && status === 'active';

  return (
    <View style={styles.wrapper}>
      <Animated.View style={[styles.dot, dotStyle, showPulseStyle ? pulseStyle : undefined]} />
      <Text
        style={[
          styles.label,
          {
            color: labelColor ?? colors.textSecondary,
            fontFamily: fontFamily.body,
            fontSize: fontSize.sm,
          },
        ]}
      >
        {label ?? config.text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  label: {},
});
