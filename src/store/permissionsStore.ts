/**
 * Permissions state: screen capture, overlay.
 * Persists conceptually for demo (in-memory; can add AsyncStorage later).
 */

export type PermissionStatus = 'granted' | 'denied' | 'pending';

export interface PermissionsState {
  screenCapture: PermissionStatus;
  overlay: PermissionStatus;
}

export const initialPermissionsState: PermissionsState = {
  screenCapture: 'pending',
  overlay: 'pending',
};

export type PermissionsAction =
  | { type: 'SET_SCREEN_CAPTURE'; payload: PermissionStatus }
  | { type: 'SET_OVERLAY'; payload: PermissionStatus }
  | { type: 'GRANT_ALL' }
  | { type: 'RESET' };

export function permissionsReducer(
  state: PermissionsState,
  action: PermissionsAction
): PermissionsState {
  switch (action.type) {
    case 'SET_SCREEN_CAPTURE':
      return { ...state, screenCapture: action.payload };
    case 'SET_OVERLAY':
      return { ...state, overlay: action.payload };
    case 'GRANT_ALL':
      return { screenCapture: 'granted', overlay: 'granted' };
    case 'RESET':
      return initialPermissionsState;
    default:
      return state;
  }
}
