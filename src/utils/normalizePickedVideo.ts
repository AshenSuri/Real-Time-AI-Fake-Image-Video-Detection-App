/**
 * Normalized shape for a gallery-picked video (safe when MIME / size metadata is missing).
 */

import type { ImagePickerAsset } from 'expo-image-picker';

export type NormalizedPickedVideo = {
  uri: string;
  name: string | null;
  mimeType: string | null;
  size: number | null;
  /** Length in milliseconds (Expo `ImagePickerAsset.duration`); null if unknown */
  duration: number | null;
  width: number | null;
  height: number | null;
};

/** Build from picker metadata — does not probe the filesystem. */
export function normalizePickedVideo(asset: ImagePickerAsset | null | undefined): NormalizedPickedVideo | null {
  if (!asset) return null;

  const uri = typeof asset.uri === 'string' ? asset.uri.trim() : '';
  if (!uri) return null;

  const dm =
    typeof asset.duration === 'number' && Number.isFinite(asset.duration) && asset.duration > 0 ? asset.duration : null;

  return {
    uri,
    name: typeof asset.fileName === 'string' && asset.fileName.trim() ? asset.fileName.trim() : null,
    mimeType: typeof asset.mimeType === 'string' && asset.mimeType.trim() ? asset.mimeType.trim() : null,
    size:
      typeof asset.fileSize === 'number' && Number.isFinite(asset.fileSize) && asset.fileSize > 0
        ? asset.fileSize
        : null,
    duration: dm,
    width:
      typeof asset.width === 'number' && Number.isFinite(asset.width) && asset.width > 0 ? asset.width : null,
    height:
      typeof asset.height === 'number' && Number.isFinite(asset.height) && asset.height > 0 ? asset.height : null,
  };
}

export function fallbackNormalizedVideo(
  uri: string,
  opts?: { name?: string | null; durationMs?: number | null },
): NormalizedPickedVideo | null {
  const u = typeof uri === 'string' ? uri.trim() : '';
  if (!u) return null;
  const dm =
    typeof opts?.durationMs === 'number' && Number.isFinite(opts.durationMs) && opts.durationMs > 250
      ? opts.durationMs
      : null;
  return {
    uri: u,
    name: opts?.name && String(opts.name).trim() ? String(opts.name).trim() : null,
    mimeType: null,
    size: null,
    duration: dm,
    width: null,
    height: null,
  };
}
