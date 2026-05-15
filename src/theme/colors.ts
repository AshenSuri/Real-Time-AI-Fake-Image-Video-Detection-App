/**
 * Color palette for light and dark themes.
 * Provides consistent, premium color tokens across the app.
 */

export const lightColors = {
  // Backgrounds
  background: '#f8f9fc',
  backgroundSecondary: '#ffffff',
  surface: '#ffffff',
  surfaceElevated: '#ffffff',

  // Text
  text: '#1a1d26',
  textSecondary: '#5c6178',
  textTertiary: '#8b8f9e',
  textInverse: '#ffffff',

  // Brand / Accent
  primary: '#2563eb',
  primaryMuted: '#3b82f6',
  accent: '#6366f1',
  accentMuted: '#818cf8',

  // Semantic
  success: '#059669',
  successMuted: '#10b981',
  warning: '#d97706',
  warningMuted: '#f59e0b',
  error: '#dc2626',
  errorMuted: '#ef4444',
  info: '#0284c7',

  // Borders & dividers
  border: '#e5e7eb',
  borderFocus: '#2563eb',

  // Glass / overlay
  glass: 'rgba(255, 255, 255, 0.72)',
  glassBorder: 'rgba(255, 255, 255, 0.24)',
  overlay: 'rgba(0, 0, 0, 0.4)',
} as const;

export const darkColors = {
  background: '#0a0a0f',
  backgroundSecondary: '#12121a',
  surface: '#16161f',
  surfaceElevated: '#1c1c28',

  text: '#f1f3f6',
  textSecondary: '#a1a5b3',
  textTertiary: '#6b7080',
  textInverse: '#0a0a0f',

  primary: '#3b82f6',
  primaryMuted: '#60a5fa',
  accent: '#818cf8',
  accentMuted: '#a5b4fc',

  success: '#10b981',
  successMuted: '#34d399',
  warning: '#f59e0b',
  warningMuted: '#fbbf24',
  error: '#ef4444',
  errorMuted: '#f87171',
  info: '#0ea5e9',

  border: '#2a2d3a',
  borderFocus: '#3b82f6',

  glass: 'rgba(22, 22, 31, 0.82)',
  glassBorder: 'rgba(255, 255, 255, 0.08)',
  overlay: 'rgba(0, 0, 0, 0.6)',
} as const;

export type ColorScheme = typeof lightColors;
