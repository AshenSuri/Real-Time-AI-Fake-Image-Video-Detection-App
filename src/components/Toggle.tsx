/**
 * Toggle: switch component with animated thumb for settings and options.
 */

import React, { useEffect } from 'react';
import { Switch, View, Text, StyleSheet, Pressable } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../context/ThemeContext';
import { spacing, fontSize, fontWeight } from '../theme';

type ToggleProps = {
  value: boolean;
  onValueChange: (value: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
};

export function Toggle({
  value,
  onValueChange,
  label,
  description,
  disabled = false,
}: ToggleProps) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  useEffect(() => {
    scale.value = withTiming(1, { duration: 150 });
  }, [value]);

  const content = (
    <View style={styles.row}>
      {(label || description) && (
        <View style={styles.labelWrap}>
          {label && (
            <Text
              style={[
                styles.label,
                {
                  color: colors.text,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.base,
                  fontWeight: fontWeight.medium,
                },
              ]}
            >
              {label}
            </Text>
          )}
          {description && (
            <Text
              style={[
                styles.desc,
                {
                  color: colors.textSecondary,
                  fontFamily: fontFamily.body,
                  fontSize: fontSize.sm,
                },
              ]}
            >
              {description}
            </Text>
          )}
        </View>
      )}
      <Animated.View style={animatedStyle}>
        <Switch
          value={value}
          onValueChange={onValueChange}
          disabled={disabled}
          trackColor={{
            false: colors.border,
            true: colors.primaryMuted,
          }}
          thumbColor={value ? colors.primary : colors.surfaceElevated}
        />
      </Animated.View>
    </View>
  );

  if (disabled) return <View style={styles.wrapper}>{content}</View>;

  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      onPressIn={() => {
        scale.value = withSpring(0.96);
      }}
      onPressOut={() => {
        scale.value = withSpring(1);
      }}
      style={styles.wrapper}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingVertical: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  labelWrap: { flex: 1, marginRight: spacing.base },
  label: {},
  desc: { marginTop: 2 },
});
