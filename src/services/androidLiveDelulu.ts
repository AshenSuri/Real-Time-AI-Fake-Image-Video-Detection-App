/**
 * Starts/stops Android screen-capture live detection (MediaProjection).
 * Used from AppStore so the Delulu swipe matches background behavior — not available in Expo Go.
 */

import { Alert, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { getResolvedApiBaseUrl } from '../config/apiBaseUrl';

type LiveDet = {
  configure: (apiBaseUrl: string) => void;
  hasOverlayPermission: () => Promise<boolean>;
  openOverlaySettings: () => void;
  requestMediaProjection: () => Promise<boolean>;
  requestFloatingTapProjection?: () => Promise<boolean>;
  setFloatingResultDeepLink?: (id: string) => void;
  stopLiveCapture: () => void;
};

function getModule(): LiveDet | null {
  if (Platform.OS !== 'android') return null;
  const m = NativeModules.LiveDetectionModule as LiveDet | undefined;
  return m ?? null;
}

export function isAndroidLiveDeluluAvailable(): boolean {
  return getModule() != null;
}

export async function startAndroidLiveDeluluFromService(): Promise<void> {
  const m = getModule();
  if (!m) throw new Error('LIVE_MODULE_MISSING');

  const base = getResolvedApiBaseUrl();
  if (!base) {
    Alert.alert('Backend URL', 'Set EXPO_PUBLIC_API_BASE_URL so live detection can reach your API.');
    throw new Error('NO_API_BASE');
  }
  m.configure(base);

  const sdk = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10) || 0;
  if (sdk >= 33) {
    const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    if (res !== PermissionsAndroid.RESULTS.GRANTED) {
      Alert.alert('Notifications', 'Allow notifications so Android can keep live detection running in the background.');
      throw new Error('NO_NOTIF');
    }
  }

  const overlay = await m.hasOverlayPermission();
  if (!overlay) {
    Alert.alert(
      'Display over other apps',
      'Grant this permission so the result bubble can appear while you use other apps.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open settings', onPress: () => m.openOverlaySettings() },
      ],
    );
    throw new Error('NO_OVERLAY');
  }

  await m.requestMediaProjection();
}

/** Tap-to-scan floating overlay (no continuous sampling). Android dev build only. */
export async function startAndroidFloatingTapDetection(): Promise<void> {
  const m = getModule() as LiveDet | null;
  if (!m?.requestFloatingTapProjection) throw new Error('LIVE_MODULE_MISSING');

  const base = getResolvedApiBaseUrl();
  if (!base) {
    Alert.alert('Backend URL', 'Set EXPO_PUBLIC_API_BASE_URL so floating detection can reach your API.');
    throw new Error('NO_API_BASE');
  }
  m.configure(base);

  const sdk = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10) || 0;
  if (sdk >= 33) {
    const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    if (res !== PermissionsAndroid.RESULTS.GRANTED) {
      Alert.alert('Notifications', 'Allow notifications so Android can keep the floating detector running.');
      throw new Error('NO_NOTIF');
    }
  }

  const overlay = await m.hasOverlayPermission();
  if (!overlay) {
    Alert.alert(
      'Display over other apps',
      'Grant this permission so the floating detector can appear while you use other apps.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open settings', onPress: () => m.openOverlaySettings() },
      ],
    );
    throw new Error('NO_OVERLAY');
  }

  await m.requestFloatingTapProjection();
}

export function stopAndroidLiveDeluluFromService(): void {
  try {
    getModule()?.stopLiveCapture();
  } catch {
    /* ignore */
  }
}
