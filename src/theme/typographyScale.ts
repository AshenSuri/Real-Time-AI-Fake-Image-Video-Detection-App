/**
 * Typography scale: semantic text styles (display, heading, title, body, caption).
 * Composes fontFamily, fontSize, lineHeight, fontWeight for consistent hierarchy.
 */

import type { TextStyle } from 'react-native';
import { fontFamily, fontSize, lineHeight, fontWeight } from './typography';

export type TypographyScaleKey = 'display' | 'heading' | 'title' | 'body' | 'caption';

/** Semantic text styles. Use for headings, body, labels. */
export const typographyScale: Record<TypographyScaleKey, TextStyle> = {
  display: {
    fontFamily: fontFamily.headingBold,
    fontSize: fontSize.xxxl,
    lineHeight: fontSize.xxxl * lineHeight.tight,
    fontWeight: fontWeight.bold,
  },
  heading: {
    fontFamily: fontFamily.headingBold,
    fontSize: fontSize.xxl,
    lineHeight: fontSize.xxl * lineHeight.tight,
    fontWeight: fontWeight.bold,
  },
  title: {
    fontFamily: fontFamily.heading,
    fontSize: fontSize.lg,
    lineHeight: fontSize.lg * lineHeight.normal,
    fontWeight: fontWeight.semibold,
  },
  body: {
    fontFamily: fontFamily.body,
    fontSize: fontSize.base,
    lineHeight: fontSize.base * lineHeight.relaxed,
    fontWeight: fontWeight.regular,
  },
  caption: {
    fontFamily: fontFamily.body,
    fontSize: fontSize.sm,
    lineHeight: fontSize.sm * lineHeight.normal,
    fontWeight: fontWeight.regular,
  },
};
