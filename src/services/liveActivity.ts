/**
 * Live Activity (iPhone Dynamic Island) for detection state.
 * Starts when detection starts, shows detection icon + animated progress; ends when detection stops.
 * iOS 16.2+ only; no-op on other platforms.
 */

import { Platform } from 'react-native';

let LiveActivity: typeof import('expo-live-activity') | null = null;
try {
  LiveActivity = require('expo-live-activity');
} catch {
  // expo-live-activity not linked (e.g. Expo Go)
}

type State = {
  title: string;
  subtitle: string;
  progressBar: { progress: number };
  imageName?: string;
  dynamicIslandImageName?: string;
};

const DEFAULT_STATE: State = {
  title: 'AI Fake Detection',
  subtitle: 'Analyzing…',
  progressBar: { progress: 0.3 },
  // Add detection.png to assets/liveActivity/ (max 4KB) and uncomment to show icon in Dynamic Island:
  // imageName: 'detection',
  // dynamicIslandImageName: 'detection',
};

function getState(progress?: number): State {
  return {
    ...DEFAULT_STATE,
    progressBar: { progress: progress ?? 0.3 },
  };
}

export function startDetectionLiveActivity(): string | undefined {
  if (Platform.OS !== 'ios' || !LiveActivity) return undefined;
  try {
    const id = LiveActivity.startActivity(
      getState(0.2),
      {
        titleColor: '#ffffff',
        subtitleColor: 'rgba(255,255,255,0.8)',
        progressViewTint: '#10b981',
        backgroundColor: '#16161f',
        timerType: 'circular',
      }
    );
    return id ?? undefined;
  } catch {
    return undefined;
  }
}

export function updateDetectionLiveActivity(
  activityId: string,
  progress: number
): void {
  if (Platform.OS !== 'ios' || !LiveActivity) return;
  try {
    LiveActivity.updateActivity(activityId, getState(progress));
  } catch {
    // ignore
  }
}

export function endDetectionLiveActivity(activityId: string): void {
  if (Platform.OS !== 'ios' || !LiveActivity) return;
  try {
    LiveActivity.stopActivity(activityId, {
      ...DEFAULT_STATE,
      subtitle: 'Stopped',
      progressBar: { progress: 0 },
    });
  } catch {
    // ignore
  }
}

export function isLiveActivityAvailable(): boolean {
  return Platform.OS === 'ios' && LiveActivity != null;
}
