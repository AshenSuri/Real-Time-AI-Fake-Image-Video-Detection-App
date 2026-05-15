/**
 * Ensures Android manifest entries for Live Scroll Detection (MediaProjection foreground service).
 * Run `npx expo prebuild` after changing this plugin. Production builds require `expo run:android`, not Expo Go.
 */
const { withAndroidManifest, AndroidConfig } = require('@expo/config-plugins');

const PERMS = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
  'android.permission.POST_NOTIFICATIONS',
];

function ensureUsesPermission(manifest, name) {
  manifest['uses-permission'] = manifest['uses-permission'] ?? [];
  const list = manifest['uses-permission'];
  const exists = list.some((p) => p.$ && p.$['android:name'] === name);
  if (!exists) {
    list.push({ $: { 'android:name': name } });
  }
}

module.exports = function withAndroidLiveDetection(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    for (const p of PERMS) {
      ensureUsesPermission(manifest, p);
    }
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    application.service = application.service ?? [];
    const svcName = '.livedetection.LiveDetectionCaptureService';
    const has = application.service.some((s) => s.$ && s.$['android:name'] === svcName);
    if (!has) {
      application.service.push({
        $: {
          'android:name': svcName,
          'android:exported': 'false',
          'android:foregroundServiceType': 'mediaProjection',
        },
      });
    }
    return cfg;
  });
};
