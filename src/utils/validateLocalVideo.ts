/**
 * Validates a copied local video file (`file://` under app sandbox). Does not rely on MIME from the picker.
 */

import type { FileInfo } from 'expo-file-system/legacy';
import * as FileSystem from 'expo-file-system/legacy';
import { logVideoFactCheck } from './videoFactCheckDebugLog';

export type LocalVideoValidationOk = {
  ok: true;
  uri: string;
  /** Bytes (from FileSystem.getInfoAsync) */
  size: number;
  info: FileInfo;
};
export type LocalVideoValidationFail = {
  ok: false;
  uri: string;
  reason: string;
};

export type LocalVideoValidationResult = LocalVideoValidationOk | LocalVideoValidationFail;

function logFailure(uri: string, reason: string, detail?: string): void {
  logVideoFactCheck('validateLocalVideo.fail', {
    uriPrefix: uri.slice(0, 160),
    reason,
    detail: detail ?? null,
  });
  if (__DEV__) {
    console.warn('[validateLocalVideo]', reason, detail ?? '', uri.slice(0, 200));
  }
}

/**
 * After `copyAsync` into `documentDirectory`, require exists + non-zero size.
 */
export async function validateLocalVideo(videoUri: string): Promise<LocalVideoValidationResult> {
  if (!videoUri || typeof videoUri !== 'string' || !videoUri.trim()) {
    const r = { ok: false as const, uri: String(videoUri), reason: 'Missing video URI after copy.' };
    logFailure(r.uri, r.reason);
    return r;
  }

  const uri = videoUri.trim();

  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) {
      const reason = 'Video file does not exist at the saved path.';
      logFailure(uri, reason);
      return { ok: false, uri, reason };
    }
    if ((info as { isDirectory?: boolean | null }).isDirectory === true) {
      const reason = 'Path points to a directory, not a video file.';
      logFailure(uri, reason);
      return { ok: false, uri, reason };
    }
    const size = typeof info.size === 'number' && Number.isFinite(info.size) ? info.size : 0;
    if (size <= 0) {
      const reason = 'Video file is empty (0 bytes) or size could not be read.';
      logFailure(uri, reason, `exists=${info.exists}`);
      return { ok: false, uri, reason };
    }

    logVideoFactCheck('validateLocalVideo.ok', {
      uriPrefix: uri.slice(0, 160),
      size,
    });

    return { ok: true, uri, size, info };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const reason = 'Could not read file info for the saved video.';
    logFailure(uri, reason, msg);
    return { ok: false, uri, reason: `${reason} (${msg})` };
  }
}
