/**
 * Store index: re-exports state types and reducers.
 * Use with React createContext + useReducer in provider components.
 */

export {
  detectionReducer,
  initialDetectionState,
  type DetectionState,
  type DetectionStatus,
  type DetectionResult,
  type DetectionSource,
  type DetectionAction,
} from './detectionStore';

export {
  settingsReducer,
  initialSettingsState,
  type SettingsState,
  type OverlayPosition,
  type SettingsAction,
} from './settingsStore';

export {
  permissionsReducer,
  initialPermissionsState,
  type PermissionsState,
  type PermissionStatus,
  type PermissionsAction,
} from './permissionsStore';
