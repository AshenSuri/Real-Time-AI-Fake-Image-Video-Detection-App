/**
 * Client-side checks before frame extraction. Codec support is device-dependent — we only gate obvious cases.
 */

import * as FileSystem from 'expo-file-system/legacy';

/** Extensions we attempt; decode still depends on OS codecs (prefer MP4 H.264). */
export const SCREENING_VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mov',
  'm4v',
  'webm',
  '3gp',
  'mkv',
  'avi',
]);

export const SCREENING_MAX_BYTES = 280 * 1024 * 1024; // 280 MB — adjust if needed
export const SCREENING_MAX_DURATION_MS = 22 * 60 * 1000; // 22 minutes

export const UNSUPPORTED_DEVICE_VIDEO_MESSAGE =
  'This video format is not supported on this device. Please try MP4 H.264.';

export type VideoInputValidation = {
  ok: true;
  extension: string;
  fileName: string;
  sizeBytes: number;
  mimeHint?: string;
};

export type VideoInputValidationFail = {
  ok: false;
  message: string;
};

function extFromUri(uri: string): string {
  const path = uri.split('?')[0] ?? '';
  const base = path.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * Validates extension + file size. Call after the file exists locally (e.g. under documentDirectory).
 */
export async function validateVideoInputForScreening(
  videoUri: string,
  opts?: { mimeType?: string | null; durationMsHint?: number | null },
): Promise<VideoInputValidation | VideoInputValidationFail> {
  if (!videoUri || typeof videoUri !== 'string' || !videoUri.trim()) {
    return { ok: false, message: 'Missing video path.' };
  }
  const uri = videoUri.trim();
  const ext = extFromUri(uri);
  if (!ext || !SCREENING_VIDEO_EXTENSIONS.has(ext)) {
    return { ok: false, message: UNSUPPORTED_DEVICE_VIDEO_MESSAGE };
  }

  let sizeBytes = 0;
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || info.isDirectory) {
      return { ok: false, message: 'Video file could not be read.' };
    }
    sizeBytes = typeof info.size === 'number' && Number.isFinite(info.size) ? info.size : 0;
  } catch {
    return { ok: false, message: 'Video file could not be read.' };
  }

  if (sizeBytes <= 0) {
    return { ok: false, message: 'Video file is empty or unreadable.' };
  }
  if (sizeBytes > SCREENING_MAX_BYTES) {
    return { ok: false, message: 'This video is too large. Try a shorter or more compressed clip (under ~280 MB).' };
  }

  const dh = opts?.durationMsHint;
  if (typeof dh === 'number' && Number.isFinite(dh) && dh > SCREENING_MAX_DURATION_MS) {
    return {
      ok: false,
      message: `This clip is longer than ${Math.round(SCREENING_MAX_DURATION_MS / 60000)} minutes. Trim it and try again.`,
    };
  }

  const fileName = uri.split('/').pop()?.split('?')[0] ?? 'video';

  return {
    ok: true,
    extension: ext,
    fileName,
    sizeBytes,
    mimeHint: typeof opts?.mimeType === 'string' ? opts.mimeType.trim() || undefined : undefined,
  };
}
