/**
 * App store: detection, settings, permissions state + detection engine.
 *
 * On Android dev builds with `LiveDetectionModule`, swipe-start runs MediaProjection live capture over other apps;
 * otherwise the dashboard uses TFLite (or SimulationDetectionEngine). Still-image classification uses `/api/predict-image`.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { Alert, NativeEventEmitter, NativeModules, Platform } from 'react-native';
import {
  detectionReducer,
  initialDetectionState,
  permissionsReducer,
  initialPermissionsState,
  settingsReducer,
  initialSettingsState,
  type DetectionAction,
  type PermissionsAction,
  type SettingsAction,
} from '../store';
import type { DetectionEngineInterface, ImageClassificationResult } from '../detection';
import { SimulationDetectionEngine } from '../detection';
import { classifyImageWithPipeline } from '../detection/classifyImagePipeline';
import { classifyImageLocalOnly } from '../detection/classifyImageLocalOnly';
import type { TFLiteDetectionEngine } from '../features/detection/engines/TFLiteDetectionEngine';
import Constants, { AppOwnership, ExecutionEnvironment } from 'expo-constants';
import {
  startDetectionLiveActivity,
  updateDetectionLiveActivity,
  endDetectionLiveActivity,
} from '../services/liveActivity';
import {
  isAndroidLiveDeluluAvailable,
  startAndroidLiveDeluluFromService,
  stopAndroidLiveDeluluFromService,
} from '../services/androidLiveDelulu';
import { LIVE_DETECTION_FRAME_EVENT, LIVE_DETECTION_STOPPED_EVENT } from '../native/liveDetection';
import type { DetectionResult } from '../store/detectionStore';

/**
 * Enough time per frame for Gemini/OpenRouter `/api/predict-image` plus local fallback after race timeout.
 * 12s was routinely hitting CLOUD_ATTEMPT_TIMEOUT on LAN phones.
 */
const VIDEO_FRAME_CLOUD_ATTEMPT_MS = 55_000;

/** True when JS runs inside the Expo Go shell (no custom native code like Nitro/TFLite). */
function isExpoGoShell(): boolean {
  return (
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
    Constants.appOwnership === AppOwnership.Expo
  );
}

function mapLiveVerdictToDashboard(
  verdict: string,
  confidence: number | undefined,
): { result: DetectionResult; confidencePct: number } {
  let c = typeof confidence === 'number' && Number.isFinite(confidence) ? confidence : 0;
  if (c > 1) c = c / 100;
  const confidencePct = Math.round(Math.max(0, Math.min(1, c)) * 100);
  const v = String(verdict || '')
    .toLowerCase()
    .replace(/-/g, '_');
  if (v === 'authentic') return { result: 'authentic', confidencePct };
  if (v === 'likely_ai_generated' || (v.includes('likely') && v.includes('ai'))) {
    return { result: 'ai_generated', confidencePct };
  }
  return { result: 'uncertain', confidencePct };
}

type DetectionDispatch = React.Dispatch<DetectionAction>;
type SettingsDispatch = React.Dispatch<SettingsAction>;
type PermissionsDispatch = React.Dispatch<PermissionsAction>;

type AppStoreContextValue = {
  detection: typeof initialDetectionState;
  dispatchDetection: DetectionDispatch;
  settings: typeof initialSettingsState;
  dispatchSettings: SettingsDispatch;
  permissions: typeof initialPermissionsState;
  dispatchPermissions: PermissionsDispatch;
  startDetection: () => Promise<void>;
  stopDetection: () => Promise<void>;
  classifyImage: (localImageUri: string) => Promise<ImageClassificationResult>;
  /** Same pipeline as `classifyImage` but caps each cloud attempt — use for sampled video frames. */
  classifyImageForVideoFrames: (localImageUri: string) => Promise<ImageClassificationResult>;
  /** Skips cloud `/api/predict-image`; TFLite/simulation only — used before optional `/api/predict-video-frame`. */
  classifyImageLocalOnlyForVideo: (localImageUri: string) => Promise<ImageClassificationResult>;
  /** True once native detection engine initialization finished (may still be simulation if TFLite failed). */
  detectionEngineReady: boolean;
};

const AppStoreContext = createContext<AppStoreContextValue | null>(null);

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [detection, dispatchDetection] = useReducer(detectionReducer, initialDetectionState);
  const [settings, dispatchSettings] = useReducer(settingsReducer, initialSettingsState);
  const [permissions, dispatchPermissions] = useReducer(permissionsReducer, initialPermissionsState);
  const [engine, setEngine] = useState<DetectionEngineInterface>(() => new SimulationDetectionEngine());
  const [detectionEngineReady, setDetectionEngineReady] = useState(false);
  const tfliteClassifierRef = useRef<TFLiteDetectionEngine | null>(null);
  const simulationClassifierRef = useRef(new SimulationDetectionEngine());

  const lastPushedResultRef = useRef<string | null>(null);
  const liveActivityIdRef = useRef<string | null>(null);
  const liveActivityIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const androidLiveActiveRef = useRef(false);
  const nativeStartPendingRef = useRef(false);

  const beginLiveActivityTicker = useCallback(() => {
    const activityId = startDetectionLiveActivity();
    if (activityId) {
      liveActivityIdRef.current = activityId;
      let step = 0;
      liveActivityIntervalRef.current = setInterval(() => {
        const id = liveActivityIdRef.current;
        if (!id) return;
        const progress = [0.2, 0.4, 0.6, 0.85, 0.5][step % 5];
        step += 1;
        updateDetectionLiveActivity(id, progress);
      }, 600);
    }
  }, []);

  const endLiveActivityTicker = useCallback(() => {
    if (liveActivityIntervalRef.current) {
      clearInterval(liveActivityIntervalRef.current);
      liveActivityIntervalRef.current = null;
    }
    const activityId = liveActivityIdRef.current;
    if (activityId) {
      endDetectionLiveActivity(activityId);
      liveActivityIdRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') {
      setDetectionEngineReady(true);
      return;
    }
    // Expo Go does not ship NitroModules / TFLite — evaluating that JS native bridge can hard-crash the shell.
    if (isExpoGoShell()) {
      console.info(
        '[AppStore] Expo Go: TFLite disabled (simulation only). Use a dev build: npx expo run:android',
      );
      setDetectionEngineReady(true);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const { TFLiteDetectionEngine } = await import('../features/detection/engines/TFLiteDetectionEngine');
        const tflite = new TFLiteDetectionEngine();
        await tflite.ensureModelLoaded();
        if (!cancelled) {
          tfliteClassifierRef.current = tflite;
          setEngine(tflite);
        }
      } catch (e) {
        console.warn('[AppStore] TFLite unavailable; using SimulationDetectionEngine.', e);
      } finally {
        if (!cancelled) setDetectionEngineReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const unsub = engine.addListener((snapshot) => {
      if (androidLiveActiveRef.current) {
        return;
      }
      dispatchDetection({ type: 'SET_STATUS', payload: snapshot.status });
      dispatchDetection({ type: 'SET_CONFIDENCE', payload: snapshot.confidence });
      dispatchDetection({ type: 'SET_LAST_RESULT', payload: snapshot.lastResult });
      if (
        snapshot.status === 'active' &&
        snapshot.lastResult &&
        lastPushedResultRef.current !== snapshot.lastResult
      ) {
        lastPushedResultRef.current = snapshot.lastResult;
        dispatchDetection({
          type: 'PUSH_RECENT',
          payload: { result: snapshot.lastResult, confidence: snapshot.confidence },
        });
      }
    });
    return unsub;
  }, [engine]);

  useEffect(() => {
    if (!isAndroidLiveDeluluAvailable()) return;
    const mod = NativeModules.LiveDetectionModule;
    if (!mod) return;
    const emitter = new NativeEventEmitter(mod);

    const onFrame = (payload: { verdict?: string; confidence?: number; error?: string }) => {
      if (!androidLiveActiveRef.current) return;
      if (payload.error) {
        Alert.alert('Live detection', payload.error);
        androidLiveActiveRef.current = false;
        stopAndroidLiveDeluluFromService();
        endLiveActivityTicker();
        dispatchDetection({ type: 'SET_STATUS', payload: 'idle' });
        dispatchDetection({ type: 'SET_CONFIDENCE', payload: 0 });
        dispatchDetection({ type: 'SET_LAST_RESULT', payload: null });
        void engine.stop();
        return;
      }
      if (!payload.verdict) return;
      const { result, confidencePct } = mapLiveVerdictToDashboard(payload.verdict, payload.confidence);
      dispatchDetection({ type: 'SET_LAST_RESULT', payload: result });
      dispatchDetection({ type: 'SET_CONFIDENCE', payload: confidencePct });
      dispatchDetection({
        type: 'PUSH_RECENT',
        payload: { result, confidence: confidencePct },
      });
    };

    const onStop = () => {
      androidLiveActiveRef.current = false;
      endLiveActivityTicker();
      dispatchDetection({ type: 'SET_STATUS', payload: 'idle' });
      dispatchDetection({ type: 'SET_CONFIDENCE', payload: 0 });
      dispatchDetection({ type: 'SET_LAST_RESULT', payload: null });
      void engine.stop();
    };

    const sub1 = emitter.addListener(LIVE_DETECTION_FRAME_EVENT, onFrame);
    const sub2 = emitter.addListener(LIVE_DETECTION_STOPPED_EVENT, onStop);
    return () => {
      sub1.remove();
      sub2.remove();
    };
  }, [engine, endLiveActivityTicker]);

  useEffect(() => {
    dispatchDetection({ type: 'SET_BATTERY_OPT', payload: settings.batteryOptimization });
  }, [settings.batteryOptimization]);

  const startDetection = useCallback(async () => {
    if (androidLiveActiveRef.current) return;

    if (isAndroidLiveDeluluAvailable()) {
      if (nativeStartPendingRef.current) return;
      nativeStartPendingRef.current = true;
      dispatchDetection({ type: 'SET_STATUS', payload: 'initializing' });
      try {
        await startAndroidLiveDeluluFromService();
        androidLiveActiveRef.current = true;
        dispatchDetection({ type: 'SET_STATUS', payload: 'active' });
        dispatchDetection({ type: 'SET_CONFIDENCE', payload: 0 });
        dispatchDetection({ type: 'SET_LAST_RESULT', payload: null });
        beginLiveActivityTicker();
        return;
      } catch {
        androidLiveActiveRef.current = false;
        dispatchDetection({ type: 'SET_STATUS', payload: 'idle' });
        return;
      } finally {
        nativeStartPendingRef.current = false;
      }
    }

    await engine.start();
    beginLiveActivityTicker();
  }, [engine, beginLiveActivityTicker]);

  const stopDetection = useCallback(async () => {
    endLiveActivityTicker();
    if (androidLiveActiveRef.current) {
      stopAndroidLiveDeluluFromService();
      androidLiveActiveRef.current = false;
    }
    await engine.stop();
  }, [engine, endLiveActivityTicker]);

  const classifyDeps = useCallback(
    () => ({
      classifyTflite:
        tfliteClassifierRef.current != null
          ? (uri: string) => tfliteClassifierRef.current!.classifyImage(uri)
          : null,
      classifySimulation: (uri: string) => simulationClassifierRef.current.classifyImage(uri),
    }),
    [],
  );

  const allowCloudInference = detection.status === 'active';

  const classifyImage = useCallback(
    (localImageUri: string): Promise<ImageClassificationResult> => {
      return classifyImageWithPipeline(localImageUri, classifyDeps(), {
        allowCloudInference,
      });
    },
    [classifyDeps, allowCloudInference],
  );

  const classifyImageForVideoFrames = useCallback(
    (localImageUri: string): Promise<ImageClassificationResult> => {
      return classifyImageWithPipeline(localImageUri, classifyDeps(), {
        cloudAttemptTimeoutMs: VIDEO_FRAME_CLOUD_ATTEMPT_MS,
        allowCloudInference,
      });
    },
    [classifyDeps, allowCloudInference],
  );

  const classifyImageLocalOnlyForVideo = useCallback((localImageUri: string): Promise<ImageClassificationResult> => {
    return classifyImageLocalOnly(localImageUri, classifyDeps());
  }, [classifyDeps]);

  const value = useMemo<AppStoreContextValue>(
    () => ({
      detection,
      dispatchDetection,
      settings,
      dispatchSettings,
      permissions,
      dispatchPermissions,
      startDetection,
      stopDetection,
      classifyImage,
      classifyImageForVideoFrames,
      classifyImageLocalOnlyForVideo,
      detectionEngineReady,
    }),
    [
      detection,
      settings,
      permissions,
      startDetection,
      stopDetection,
      classifyImage,
      classifyImageForVideoFrames,
      classifyImageLocalOnlyForVideo,
      detectionEngineReady,
    ]
  );

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
}

export function useAppStore() {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error('useAppStore must be used within AppStoreProvider');
  return ctx;
}
