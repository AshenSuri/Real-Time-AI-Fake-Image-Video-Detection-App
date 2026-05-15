/**
 * Listens for Android floating-overlay tap results, persists to SQLite, and wires deep links.
 */

import { useEffect } from 'react';
import { Linking, NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { persistFloatingOverlayFactCheck } from '../services/factCheckService';
import { LIVE_DETECTION_FLOATING_RESULT_EVENT } from '../native/liveDetection';
import { rootNavigationRef } from './navigationRef';

function parseFactCheckIdFromUrl(url: string): string | null {
  const m = url.match(/(?:^|\/|\?)result\/(\d+)/i) ?? url.match(/factCheckId=(\d+)/i);
  return m ? String(m[1]) : null;
}

export function FloatingDetectionListener() {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const mod = NativeModules.LiveDetectionModule as
      | { setFloatingResultDeepLink?: (id: string) => void }
      | undefined;
    if (!mod) return;

    const emitter = new NativeEventEmitter(NativeModules.LiveDetectionModule);
    const sub = emitter.addListener(
      LIVE_DETECTION_FLOATING_RESULT_EVENT,
      async (payload: { rawJson?: string; jpegBase64?: string }) => {
        const rawJson = typeof payload?.rawJson === 'string' ? payload.rawJson : '';
        const jpegBase64 = typeof payload?.jpegBase64 === 'string' ? payload.jpegBase64 : '';
        if (!rawJson || !jpegBase64) return;
        try {
          const insertId = await persistFloatingOverlayFactCheck({ rawJson, jpegBase64 });
          mod.setFloatingResultDeepLink?.(String(insertId));
        } catch (e) {
          if (__DEV__) {
            console.warn('[FloatingDetectionListener] persist failed', e);
          }
        }
      },
    );

    const openFromUrl = (url: string | null) => {
      if (!url) return;
      const id = parseFactCheckIdFromUrl(url);
      if (!id || !rootNavigationRef.isReady()) return;
      rootNavigationRef.navigate('Main', {
        screen: 'RecordDetail',
        params: { factCheckId: id },
      });
    };

    const linkSub = Linking.addEventListener('url', ({ url }) => openFromUrl(url));
    void Linking.getInitialURL().then(openFromUrl);

    return () => {
      sub.remove();
      linkSub.remove();
    };
  }, []);

  return null;
}
