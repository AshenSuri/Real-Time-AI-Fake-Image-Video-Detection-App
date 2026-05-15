/**
 * Glass surface specification.
 * Use for primary surfaces only to avoid clutter and performance cost.
 */

/** Blur radius for glass effect (iOS BlurView / Android equivalent). */
export const glassBlur = {
  none: 0,
  sm: 8,
  md: 16,
  lg: 24,
} as const;

/** Recommended border opacity for glass borders (0–1). */
export const glassBorderOpacity = {
  none: 0,
  subtle: 0.08,
  default: 0.12,
  strong: 0.24,
} as const;

/** Elevation mapping for glass surfaces (Android elevation / iOS shadow tier). */
export const glassElevation = {
  flat: 0,
  low: 2,
  medium: 4,
  high: 8,
} as const;

export type GlassBlurLevel = keyof typeof glassBlur;
export type GlassBorderOpacityLevel = keyof typeof glassBorderOpacity;
export type GlassElevationLevel = keyof typeof glassElevation;

/** Preset: standard card-style glass. */
export const glassPreset = {
  blur: glassBlur.md,
  borderOpacity: glassBorderOpacity.default,
  elevation: glassElevation.low,
} as const;

/** Preset: overlay / modal glass. */
export const glassOverlayPreset = {
  blur: glassBlur.lg,
  borderOpacity: glassBorderOpacity.subtle,
  elevation: glassElevation.medium,
} as const;
