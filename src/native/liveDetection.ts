/**
 * Android-only live scroll detection (MediaProjection). Requires a dev / custom native build (`expo run:android`).
 * Expo Go does not include `LiveDetectionModule`.
 */

export const LIVE_DETECTION_FRAME_EVENT = 'LiveDetectionFrameResult';
export const LIVE_DETECTION_STOPPED_EVENT = 'LiveDetectionStopped';
/** Android tap-to-scan floating overlay finished capture + HTTP; payload includes rawJson + jpegBase64. */
export const LIVE_DETECTION_FLOATING_RESULT_EVENT = 'LiveDetectionFloatingResult';
