/**
 * Detection state: status, confidence, last result.
 * Single source of truth for detection UI; pluggable engine via DetectionEngineInterface.
 */

/** Dashboard live engine state (idle / initializing / active). */
export type DetectionStatus = 'idle' | 'initializing' | 'active';

export type DetectionResult = 'authentic' | 'ai_generated' | 'uncertain';

/** Origin of the last image classification (cloud API, on-device TFLite, or simulation). */
export type DetectionSource = 'cloud_api' | 'local_tflite' | 'simulation' | 'floating_overlay';

export interface DetectionRecord {
  id: string;
  source: string;
  result: DetectionResult;
  confidence: number;
}

export interface DetectionState {
  status: DetectionStatus;
  confidence: number;
  lastResult: DetectionResult | null;
  batteryOptimization: boolean;
  recentResults: DetectionRecord[];
}

const MAX_RECENT = 3;

export const initialDetectionState: DetectionState = {
  status: 'idle',
  confidence: 0,
  lastResult: null,
  batteryOptimization: true,
  recentResults: [],
};

export type DetectionAction =
  | { type: 'SET_STATUS'; payload: DetectionStatus }
  | { type: 'SET_CONFIDENCE'; payload: number }
  | { type: 'SET_LAST_RESULT'; payload: DetectionResult | null }
  | { type: 'PUSH_RECENT'; payload: { result: DetectionResult; confidence: number; source?: string } }
  | { type: 'SET_BATTERY_OPT'; payload: boolean }
  | { type: 'RESET' };

export function detectionReducer(state: DetectionState, action: DetectionAction): DetectionState {
  switch (action.type) {
    case 'SET_STATUS':
      return { ...state, status: action.payload };
    case 'SET_CONFIDENCE':
      return { ...state, confidence: Math.max(0, Math.min(100, action.payload)) };
    case 'SET_LAST_RESULT':
      return { ...state, lastResult: action.payload };
    case 'PUSH_RECENT': {
      const source = action.payload.source?.trim() || 'Dashboard';
      const record: DetectionRecord = {
        id: Date.now().toString(),
        source,
        result: action.payload.result,
        confidence: action.payload.confidence,
      };
      return {
        ...state,
        recentResults: [record, ...state.recentResults].slice(0, MAX_RECENT),
      };
    }
    case 'SET_BATTERY_OPT':
      return { ...state, batteryOptimization: action.payload };
    case 'RESET':
      return initialDetectionState;
    default:
      return state;
  }
}
