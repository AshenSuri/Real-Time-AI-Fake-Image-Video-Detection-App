/**
 * Settings state: sensitivity, overlay position, toggles.
 * Single source of truth for settings UI.
 */

export type OverlayPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface SettingsState {
  sensitivity: number;
  overlayPosition: OverlayPosition;
  batteryOptimization: boolean;
  notifications: boolean;
  hapticFeedback: boolean;
}

export const initialSettingsState: SettingsState = {
  sensitivity: 70,
  overlayPosition: 'top-right',
  batteryOptimization: true,
  notifications: true,
  hapticFeedback: true,
};

export type SettingsAction =
  | { type: 'SET_SENSITIVITY'; payload: number }
  | { type: 'SET_OVERLAY_POSITION'; payload: OverlayPosition }
  | { type: 'SET_BATTERY_OPTIMIZATION'; payload: boolean }
  | { type: 'SET_NOTIFICATIONS'; payload: boolean }
  | { type: 'SET_HAPTIC_FEEDBACK'; payload: boolean }
  | { type: 'RESET' };

export function settingsReducer(state: SettingsState, action: SettingsAction): SettingsState {
  switch (action.type) {
    case 'SET_SENSITIVITY':
      return { ...state, sensitivity: Math.max(0, Math.min(100, action.payload)) };
    case 'SET_OVERLAY_POSITION':
      return { ...state, overlayPosition: action.payload };
    case 'SET_BATTERY_OPTIMIZATION':
      return { ...state, batteryOptimization: action.payload };
    case 'SET_NOTIFICATIONS':
      return { ...state, notifications: action.payload };
    case 'SET_HAPTIC_FEEDBACK':
      return { ...state, hapticFeedback: action.payload };
    case 'RESET':
      return initialSettingsState;
    default:
      return state;
  }
}
