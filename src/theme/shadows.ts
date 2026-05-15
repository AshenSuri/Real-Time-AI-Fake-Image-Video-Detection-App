/**
 * Soft shadow definitions for iOS and Android.
 * Premium, subtle elevation without harsh edges.
 */

import { Platform } from 'react-native';

const shadowSm = Platform.select({
  ios: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
  },
  android: { elevation: 2 },
  default: { elevation: 2 },
});

const shadowMd = Platform.select({
  ios: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  android: { elevation: 4 },
  default: { elevation: 4 },
});

const shadowLg = Platform.select({
  ios: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 16,
  },
  android: { elevation: 8 },
  default: { elevation: 8 },
});

const shadowXl = Platform.select({
  ios: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
  },
  android: { elevation: 12 },
  default: { elevation: 12 },
});

export const shadows = {
  none: {
    shadowColor: 'transparent',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
  sm: shadowSm ?? { elevation: 2 },
  md: shadowMd ?? { elevation: 4 },
  lg: shadowLg ?? { elevation: 8 },
  xl: shadowXl ?? { elevation: 12 },
};
