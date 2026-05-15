/**
 * User-facing summaries for Fact Checking failures (screens should not expose raw stacks).
 */

import {
  userMessageForVideoImportReason,
  type VideoImportResult,
} from '../services/videoImportService';
import { HISTORY_DB_USER_MESSAGE, isLikelySqliteHistoryError } from './friendlyHistoryDbError';

export type VideoUiPhase = 'pick' | 'extract' | 'classify' | 'save';

export type FriendlyVideoAnalysis = {
  title: string;
  message: string;
  phase?: VideoUiPhase;
};

export function friendlyVideoAnalysisError(raw: unknown, opts?: { hasApiBaseUrl?: boolean }): FriendlyVideoAnalysis {
  const msg = raw instanceof Error ? raw.message : String(raw ?? 'Unknown error');

  const hasApi = opts?.hasApiBaseUrl ?? false;

  const importPrefix = 'VIDEO_IMPORT_FAILED|';
  if (msg.startsWith(importPrefix)) {
    const rest = msg.slice(importPrefix.length);
    const bar = rest.indexOf('|');
    const reasonRaw = bar >= 0 ? rest.slice(0, bar) : 'unknown';
    const validReasons: Extract<VideoImportResult, { success: false }>['reason'][] = [
      'permission_denied',
      'missing_uri',
      'copy_failed',
      'file_not_found',
      'empty_file',
      'unsupported_format',
      'cloud_file_unavailable',
      'unknown',
    ];
    const reason = validReasons.includes(reasonRaw as (typeof validReasons)[number])
      ? (reasonRaw as Extract<VideoImportResult, { success: false }>['reason'])
      : 'unknown';
    return {
      title: 'Could not import video',
      message: userMessageForVideoImportReason(reason),
      phase: 'pick',
    };
  }

  /** Legacy pipeline token; treat like import/copy failure (older builds / nested errors). */
  if (msg.includes('VIDEO_COPY_FAILED')) {
    return {
      title: 'Could not import video',
      message: userMessageForVideoImportReason('copy_failed'),
      phase: 'pick',
    };
  }

  const inputInvalidPrefix = 'VIDEO_INPUT_INVALID|';
  if (msg.startsWith(inputInvalidPrefix)) {
    const detail = msg.slice(inputInvalidPrefix.length).trim();
    return {
      title: 'Video not ready',
      message: detail || 'This clip could not be used. Try MP4 (H.264 + AAC) or a shorter file.',
      phase: 'pick',
    };
  }

  if (msg.includes('VIDEO_SCREENING_NO_FRAMES')) {
    return {
      title: 'Could not analyze video',
      message: 'Could not analyze this video.',
      phase: 'extract',
    };
  }

  if (msg.includes('VIDEO_EXTRACT_TIMEOUT')) {
    return {
      title: 'Video sampling timed out',
      message:
        'Reading frames from this clip took too long. Try a shorter MP4 (H.264 + AAC), close other apps, and pick the file again.',
      phase: 'extract',
    };
  }

  if (msg.includes('VIDEO_SCREENING_EXTRACT_FAILED')) {
    return {
      title: 'Could not read frames',
      message:
        'We could not pull enough frames from this clip on this device. Try MP4 H.264 + AAC, re-export from your gallery, or pick a shorter clip.',
      phase: 'extract',
    };
  }

  if (msg.includes('VIDEO_VALIDATION_FAILED')) {
    return {
      title: 'Saved video unreadable',
      message:
        'The clip in the local folder could not be read (missing or zero size). Pick the video again or export a short MP4.',
      phase: 'pick',
    };
  }

  if (msg.includes('UNSUPPORTED_VIDEO_FORMAT')) {
    return {
      title: 'Unsupported format',
      message:
        'This file type usually does not play well everywhere. Export as MP4 (H.264 video + AAC audio) under one minute.',
      phase: 'pick',
    };
  }

  if (msg.includes('VIDEO_PREFLIGHT_NO_THUMBNAIL') || msg.includes('VIDEO_PREFLIGHT')) {
    return {
      title: 'Could not read video',
      message:
        'We could not decode the first frame. Try a shorter MP4 (H.264 + AAC), re-export from your gallery, or pick the file again.',
      phase: 'extract',
    };
  }

  if (msg.includes('VIDEO_EXTRACT_EMPTY')) {
    return {
      title: 'Could not sample frames',
      message:
        'Unable to analyze this video. Try a shorter MP4/H.264 video, or re-export the clip from Photos.',
      phase: 'extract',
    };
  }

  if (msg.includes('VIDEO_RESIZE_FAILED')) {
    return {
      title: 'Could not prepare frames',
      message:
        'Frames were read but could not be resized for detection. Try another MP4 export or restart the app and pick again.',
      phase: 'extract',
    };
  }

  if (msg.includes('VIDEO_CLASSIFY_ALL_FAILED')) {
    return {
      title: 'Could not classify video',
      message:
        'Unable to analyze this video. Try a shorter MP4/H.264 video.' +
        (hasApi ?
          ' The server may be slow or unreachable — check your connection and API settings.'
        : ' Set EXPO_PUBLIC_API_BASE_URL to your backend, or use a dev build with on-device inference.'),
      phase: 'classify',
    };
  }

  if (msg.includes('VIDEO_FRAMES_UNAVAILABLE_WEB')) {
    return {
      title: 'Video sampling unavailable',
      message:
        'Frame sampling needs the iOS or Android app (expo-video-thumbnails). On web, use an image or open this screen on a device.',
      phase: 'extract',
    };
  }

  if (msg.includes('No video URI')) {
    return { title: 'Could not load video', message: msg, phase: 'pick' };
  }

  if (/No frames could be extracted|thumbnail|decoded|VIDEO_FRAMES|codec/i.test(msg)) {
    return {
      title: 'Could not sample video',
      message:
        'We could not decode frames from this clip. Try a shorter MP4 (H.264), re-export from Photos, or reopen the picker.',
      phase: 'extract',
    };
  }

  if (msg.includes('PREDICT_VIDEO_UNREACHABLE')) {
    return {
      title: 'Cannot reach screening server',
      message:
        'Check that the backend is running on your network, your phone has Wi‑Fi, and EXPO_PUBLIC_API_BASE_URL points to http://<your-PC-LAN-IP>:3000 (same port as the server).',
      phase: 'classify',
    };
  }

  if (msg.includes('PREDICT_VIDEO_INVALID_JSON') || msg.includes('PREDICT_VIDEO_INVALID_RESPONSE')) {
    return {
      title: 'Cloud video screening unavailable',
      message:
        'The server returned an unexpected response for batched video screening. Update the backend, then try again.',
      phase: 'classify',
    };
  }

  if (msg.includes('PREDICT_VIDEO_PAYLOAD_TOO_LARGE')) {
    return {
      title: 'Video too large for upload',
      message:
        'Too many or too large frames for one request. Try a shorter clip so fewer samples are needed.',
      phase: 'classify',
    };
  }

  if (msg.includes('PREDICT_VIDEO_UPSTREAM')) {
    return {
      title: 'Vision service busy',
      message:
        'The screening service timed out or returned an error. Wait a moment and retry, or use a shorter clip.',
      phase: 'classify',
    };
  }

  if (msg.includes('PREDICT_VIDEO_NO_FRAMES')) {
    return {
      title: 'No frames to analyze',
      message: 'No frames were prepared for upload. Try picking the video again.',
      phase: 'extract',
    };
  }

  if (msg.includes('PREDICT_VIDEO_TIMEOUT')) {
    return {
      title: 'Request timed out',
      message:
        'The screening request took too long. Try again on Wi‑Fi, use a shorter clip, or wait if the server is busy.',
      phase: 'classify',
    };
  }

  if (msg.includes('PREDICT_VIDEO_RATE_LIMIT')) {
    return {
      title: 'Too many requests',
      message: 'The vision service rate-limited this request. Wait a minute and try again.',
      phase: 'classify',
    };
  }

  if (msg.includes('PREDICT_VIDEO_SERVER_AUTH')) {
    return {
      title: 'Server API key rejected',
      message:
        'The backend OpenAI key was rejected. Update OPENAI_API_KEY in server/.env on the PC running the API, then restart the server.',
      phase: 'classify',
    };
  }

  if (msg.includes('PREDICT_VIDEO_SERVER_CONFIG')) {
    return {
      title: 'Server not configured',
      message:
        'The screening server is missing API keys or configuration. Add OPENAI_API_KEY to server/.env and restart the backend.',
      phase: 'classify',
    };
  }

  if (isLikelySqliteHistoryError(msg)) {
    return {
      title: 'History unavailable',
      message: HISTORY_DB_USER_MESSAGE,
      phase: 'save',
    };
  }

  if (/classification failed/i.test(msg) && /simulate|offline|Unavailable/i.test(msg) === false) {
    const apiHint =
      hasApi ?
        '\nCloud check timed out or failed quickly for each frame — your app kept going but got no verdicts.'
      : '\nSet EXPO_PUBLIC_API_BASE_URL to your backend, or use a dev build with on-device inference.';
    return {
      title: 'Unable to classify frames',
      message:
        'Frames were sampled, but inference did not succeed for enough frames.' +
        apiHint +
        '\nTips: shorten the clip, disable VPN, verify the server / keys, then try again.',
      phase: 'classify',
    };
  }

  if (/classification failed/i.test(msg)) {
    return {
      title: 'Unable to classify video',
      message: msg.replace(/^No frames.*$/m, '').trim(),
      phase: 'classify',
    };
  }

  if (/network|internet|offline|ENOTFOUND|Failed to fetch|Network request failed/i.test(msg)) {
    return {
      title: 'Network issue',
      message:
        'Check your internet connection. Without the cloud API this build still falls back to on-device/demo modes when reachable.',
      phase: 'classify',
    };
  }

  return {
    title: 'Something went wrong',
    message:
      `${msg.replace(/\n\s+at\s+.*/gm, '').replace(/\r/g, '').trim().slice(0, 400) || 'Please try again.'}\nIf this repeats, export a short MP4 (H.264) and confirm API settings.`,
    phase: undefined,
  };
}
