/**
 * Resolves `EXPO_PUBLIC_API_BASE_URL` for the detection backend.
 * On a physical device, `http://localhost:3000` points at the phone — when Expo provides
 * a LAN packager host, localhost is remapped so the device can reach the dev machine.
 */

import Constants from 'expo-constants';
import { Platform } from 'react-native';

function getDevPackagerLanHost(): string | null {
  const hostUri = Constants.expoConfig?.hostUri;
  if (typeof hostUri === 'string' && hostUri.length > 0) {
    const h = hostUri.split(':')[0]?.trim();
    if (h && h !== 'localhost' && h !== '127.0.0.1') return h;
  }
  const dbg =
    Constants.manifest && typeof Constants.manifest === 'object' && 'debuggerHost' in Constants.manifest
      ? (Constants.manifest as { debuggerHost?: string }).debuggerHost
      : undefined;
  if (typeof dbg === 'string' && dbg.length > 0) {
    const h = dbg.split(':')[0]?.trim();
    if (h && h !== 'localhost' && h !== '127.0.0.1') return h;
  }
  return null;
}

/**
 * Trimmed backend root (no trailing slash), or `null` if unset.
 */
export function getResolvedApiBaseUrl(): string | null {
  const raw = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;

  let base = raw.trim().replace(/\/$/, '');

  if (Platform.OS === 'web') return base;

  try {
    const url = new URL(base);
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') {
      const lan = getDevPackagerLanHost();
      if (lan) {
        url.hostname = lan;
        base = url.toString().replace(/\/$/, '');
        if (__DEV__) {
          console.log('[apiBaseUrl] device: remapped API host to dev machine LAN:', base);
        }
      }
    }
  } catch {
    /* keep base */
  }

  return base;
}
