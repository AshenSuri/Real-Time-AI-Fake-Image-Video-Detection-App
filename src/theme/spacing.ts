/**
 * Spacing scale for consistent layout.
 * Base unit: 4px. Use multiples for rhythm.
 */

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
  section: 48,
  screen: 56,
} as const;

export type SpacingKey = keyof typeof spacing;
