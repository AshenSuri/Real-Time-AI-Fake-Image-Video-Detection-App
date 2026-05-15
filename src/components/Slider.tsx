/**
 * Slider: sensitivity or numeric setting with label and value.
 * Discrete steps for Expo Go compatibility; tap segment to set value.
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { spacing, fontSize, fontWeight } from '../theme';

type SliderProps = {
  label: string;
  value: number;
  onValueChange: (value: number) => void;
  minimumValue?: number;
  maximumValue?: number;
  step?: number;
  valueLabel?: (v: number) => string;
};

const SEGMENTS = 10;

export function Slider({
  label,
  value,
  onValueChange,
  minimumValue = 0,
  maximumValue = 100,
  step = 1,
  valueLabel = (v) => `${Math.round(v)}%`,
}: SliderProps) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;

  const range = maximumValue - minimumValue;
  const segmentValue = range / SEGMENTS;
  const currentIndex = Math.min(
    SEGMENTS,
    Math.max(0, Math.round((value - minimumValue) / segmentValue))
  );

  const setFromIndex = (i: number) => {
    const raw = minimumValue + (i / SEGMENTS) * range;
    const stepped = Math.round(raw / step) * step;
    onValueChange(Math.min(maximumValue, Math.max(minimumValue, stepped)));
  };

  return (
    <View style={styles.wrapper}>
      <View style={styles.labelRow}>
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
        <Text
          style={[
            styles.value,
            {
              color: colors.primary,
              fontFamily: fontFamily.accent,
              fontSize: fontSize.sm,
            },
          ]}
        >
          {valueLabel(value)}
        </Text>
      </View>
      <View style={styles.trackRow}>
        <View style={[styles.track, { backgroundColor: colors.border }]}>
          <View
            style={[
              styles.fill,
              {
                width: `${(currentIndex / SEGMENTS) * 100}%`,
                backgroundColor: colors.primary,
              },
            ]}
          />
        </View>
        <View style={StyleSheet.absoluteFill}>
          {Array.from({ length: SEGMENTS + 1 }).map((_, i) => (
            <Pressable
              key={i}
              onPress={() => setFromIndex(i)}
              style={[styles.segment, { width: `${100 / (SEGMENTS + 1)}%`, left: `${(i / (SEGMENTS + 1)) * 100}%` }]}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { paddingVertical: spacing.md },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  label: {},
  value: {},
  trackRow: { position: 'relative', height: 24, justifyContent: 'center' },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 3,
  },
  segment: {
    position: 'absolute',
    top: -8,
    bottom: -8,
  },
});
