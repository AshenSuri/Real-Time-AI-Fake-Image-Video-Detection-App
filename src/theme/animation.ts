/**
 * Animation constants: durations, spring configs, easing.
 * Use for system feedback > user feedback > decorative.
 */

/** Durations in ms. Prefer short for feedback, longer for transitions. */
export const duration = {
  instant: 0,
  fast: 150,
  normal: 250,
  slow: 400,
  verySlow: 600,
} as const;

/** Reanimated spring configs. */
export const spring = {
  /** Snappy feedback (buttons, toggles). */
  snappy: {
    damping: 20,
    mass: 0.8,
    stiffness: 400,
  },
  /** Gentle transition (modals, panels). */
  gentle: {
    damping: 25,
    mass: 1,
    stiffness: 200,
  },
  /** Bouncy (attention, success). */
  bouncy: {
    damping: 12,
    mass: 0.8,
    stiffness: 180,
  },
  /** Minimal motion (subtle state change). */
  minimal: {
    damping: 28,
    mass: 1,
    stiffness: 300,
  },
} as const;

/** Easing preset names for withTiming. Use Easing.bezier(...) from Reanimated. */
export const easingPresets = {
  /** Standard ease-in-out. */
  standard: [0.4, 0, 0.2, 1] as const,
  /** Ease-out for enter. */
  enter: [0, 0, 0.2, 1] as const,
  /** Ease-in for exit. */
  exit: [0.4, 0, 1, 1] as const,
  /** Sharp for quick feedback. */
  sharp: [0.4, 0, 0.6, 1] as const,
} as const;

export type DurationKey = keyof typeof duration;
export type SpringKey = keyof typeof spring;
export type EasingPresetKey = keyof typeof easingPresets;
