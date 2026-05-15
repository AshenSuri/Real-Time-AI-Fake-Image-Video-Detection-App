const { existsSync } = require('fs');
const { join } = require('path');

const asset = (name) => (existsSync(join(__dirname, 'assets', name)) ? `./assets/${name}` : null);

module.exports = {
  expo: {
    name: 'AI Fake Detection',
    slug: 'ai-fake-detection-app',
    version: '1.0.0',
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    icon: asset('icon.png'),
    splash: {
      image: asset('splash-icon.png') ?? asset('icon.png') ?? './assets/icon.png',
      resizeMode: 'contain',
      backgroundColor: '#0a0a0f',
    },
    assetBundlePatterns: ['**/*'],
    ios: { supportsTablet: true, bundleIdentifier: 'com.aifakedetection.app' },
    android: {
      adaptiveIcon: {
        foregroundImage:
          asset('adaptive-icon.png') ?? asset('icon.png') ?? './assets/icon.png',
        backgroundColor: '#0a0a0f',
      },
      package: 'com.aifakedetection.app',
      softwareKeyboardLayoutMode: 'resize',
      /** HTTP to dev machine (LAN) for EXPO_PUBLIC_API_BASE_URL; debug manifest also sets this. */
      usesCleartextTraffic: true,
    },
    plugins: [
      'expo-font',
      'expo-video',
      'expo-splash-screen',
      'expo-sqlite',
      'react-native-fast-tflite',
      './plugins/withAndroidLiveDetection',
    ],
    scheme: 'aifakedetection',
    /** Avoid OTA checks in dev / local builds (no EAS Update URL) — prevents "Failed to download remote update". */
    updates: {
      enabled: false,
      checkAutomatically: 'NEVER',
    },
  },
};
