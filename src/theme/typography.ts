/**
 * Typography system: heading, accent, and body fonts with scale.
 * Uses Quicksand (loaded in App) for a friendly, rounded look.
 */

export const fontFamily = {
  heading: 'Quicksand_500Medium',
  headingBold: 'Quicksand_700Bold',
  accent: 'Quicksand_600SemiBold',
  body: 'Quicksand_400Regular',
  mono: 'Quicksand_400Regular',
};

export const fontSize = {
  xs: 11,
  sm: 13,
  base: 15,
  md: 17,
  lg: 20,
  xl: 24,
  xxl: 28,
  xxxl: 34,
} as const;

export const lineHeight = {
  tight: 1.2,
  normal: 1.4,
  relaxed: 1.5,
  loose: 1.65,
} as const;

export const fontWeight = {
  regular: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  bold: '700' as const,
};

export type Typography = {
  fontFamily: typeof fontFamily;
  fontSize: typeof fontSize;
  lineHeight: typeof lineHeight;
  fontWeight: typeof fontWeight;
};
