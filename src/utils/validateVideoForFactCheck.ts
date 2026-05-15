/**
 * Guards before running the bounded video sampling pipeline (no crashes on bad picks).
 */

import * as FileSystem from 'expo-file-system/legacy';

export type PickerLikeVideo = {
  uri?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
};

const SUPPORTED_HINT = /\.(mp4|m4v|mov)(\?|$)/i;

/** True if MIME/extension suggests a prioritized container (best-effort; many galleries omit MIME). */
export function videoFormatLooksUnsupported(asset: PickerLikeVideo): boolean {
  const mime = (asset.mimeType ?? '').toLowerCase();
  const name = (asset.fileName ?? '').toLowerCase();
  const uri = (asset.uri ?? '').toLowerCase();
  if (mime.startsWith('video/')) {
    /** Allow common H.264-ish containers (+ webm decoded on web player). */
    if (
      mime.includes('mp4') ||
      mime.includes('quicktime') ||
      mime.includes('x-m4v') ||
      mime.includes('mpeg') ||
      mime.includes('webm') ||
      mime.includes('3gpp')
    ) {
      return false;
    }
    return true;
  }
  /** No MIME → infer from extension if present */
  if (name && !SUPPORTED_HINT.test(name) && /\.(mkv|avi|wmv|flv|ogv)$/i.test(name)) return true;
  if (uri && !SUPPORTED_HINT.test(uri.split('?')[0]!) && /\.(mkv|avi|wmv|flv|ogv)/i.test(uri)) return true;
  return false;
}

/**
 * Lightweight existence check before heavy work (native file/content URIs; web often omits usable FileSystem APIs).
 *
 * @returns {{ ok: true } | { ok: false; reason: string }}
 */
export async function assertVideoSourceReadable(uri: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!uri || typeof uri !== 'string') {
    return { ok: false, reason: 'No video URI was returned from the picker.' };
  }

  /** Web / blobs: expo-file-system may not stat these paths reliably */
  const isProbablyWebBlob = /^blob:/i.test(uri) || /^data:/i.test(uri) || /^https?:/i.test(uri);
  if (isProbablyWebBlob) return { ok: true };

  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) {
      return { ok: false, reason: 'The selected video file is no longer reachable. Pick the file again.' };
    }
  } catch {
    return {
      ok: false,
      reason: 'Could not verify the selected video file. Pick again or export as MP4 (H.264/AAC).',
    };
  }
  return { ok: true };
}
