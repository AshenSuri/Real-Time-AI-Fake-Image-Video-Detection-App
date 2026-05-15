/**
 * Theme index: exports colors, spacing, typography, shadows, glass, animation.
 * Single import for design tokens.
 */

import { lightColors, darkColors, type ColorScheme } from './colors';
import { spacing } from './spacing';
import { fontFamily, fontSize, lineHeight, fontWeight } from './typography';
import { shadows } from './shadows';
import { typographyScale } from './typographyScale';
import * as glass from './glass';
import * as animation from './animation';
import * as tokens from './tokens';

export const lightTheme = {
  colors: lightColors,
  spacing,
  fontFamily,
  fontSize,
  lineHeight,
  fontWeight,
  typographyScale,
  shadows,
  glass,
  animation,
  tokens,
  isDark: false,
};

export const darkTheme = {
  colors: darkColors,
  spacing,
  fontFamily,
  fontSize,
  lineHeight,
  fontWeight,
  typographyScale,
  shadows,
  glass,
  animation,
  tokens,
  isDark: true,
};

/** Resolved active theme — light or dark (not literally `typeof lightTheme` alone, which over-narrows colors). */
export type AppTheme = typeof lightTheme | typeof darkTheme;
export { lightColors, darkColors, spacing, fontFamily, fontSize, lineHeight, fontWeight, shadows, typographyScale, glass, animation, tokens };
export type { ColorScheme };
