/**
 * Design system: semantic token roles.
 * Use these keys when styling; map to actual values via theme.colors.
 */

/** Color roles for consistent UI. Prefer these over raw palette keys. */
export const colorRoles = [
  'background',
  'surface',
  'accent',
  'success',
  'danger',
  'warning',
  'text',
  'textSecondary',
  'border',
] as const;

export type ColorRole = (typeof colorRoles)[number];

/** Maps semantic role to theme color key. Use theme.colors[roleToColorKey[role]]. */
export const roleToColorKey: Record<ColorRole, string> = {
  background: 'background',
  surface: 'surface',
  accent: 'accent',
  success: 'success',
  danger: 'error',
  warning: 'warning',
  text: 'text',
  textSecondary: 'textSecondary',
  border: 'border',
};

/** Spacing scale: 4px base. Use for layout rhythm. */
export const spacingScale = [4, 8, 12, 16, 24, 32] as const;
export type SpacingScaleValue = (typeof spacingScale)[number];
