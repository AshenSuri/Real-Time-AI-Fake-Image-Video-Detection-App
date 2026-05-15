/**
 * Capability flags for system overlay + screen capture (Android dev build).
 * Expo Go / iOS / web cannot use the native floating overlay pipeline.
 */

import { NativeModules, Platform } from 'react-native';
import Constants, { AppOwnership, ExecutionEnvironment } from 'expo-constants';

function isExpoGoShell(): boolean {
  return (
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
    Constants.appOwnership === AppOwnership.Expo
  );
}

function hasLiveDetectionNativeModule(): boolean {
  return Platform.OS === 'android' && NativeModules.LiveDetectionModule != null;
}

/** True when the OS can show TYPE_APPLICATION_OVERLAY (requires dev build with native module). */
export const supportsSystemOverlay: boolean = hasLiveDetectionNativeModule();

/** True when MediaProjection-based capture is available (same gate as overlay in this app). */
export const supportsScreenCapture: boolean = hasLiveDetectionNativeModule();

/**
 * Tap-to-scan floating detection: Android dev build only, not Expo Go.
 * Requires `npx expo run:android` after native code is present.
 */
export const supportsFloatingDetection: boolean =
  supportsScreenCapture && !isExpoGoShell() && Platform.OS === 'android';
