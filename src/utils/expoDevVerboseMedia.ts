/**
 * Opt-in noisy console logs for the media / fact-check pipeline.
 * Set `EXPO_PUBLIC_DEBUG_VIDEO_FACT_CHECK=1` in `.env` and restart Expo.
 */

export function isExpoDevVerboseMediaDebug(): boolean {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return false;
  const v = String(process.env.EXPO_PUBLIC_DEBUG_VIDEO_FACT_CHECK ?? '')
    .trim()
    .toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}
