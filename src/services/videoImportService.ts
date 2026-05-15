/**
 * Robust video import: normalize URIs, copy into `documentDirectory/videos/`,
 * fall back to accessible picker URIs when copy is impossible, structured errors (no raw throws to UI).
 */

import * as FileSystem from 'expo-file-system/legacy';
import type { ImagePickerAsset } from 'expo-image-picker';

import { isExpoDevVerboseMediaDebug } from '../utils/expoDevVerboseMedia';

const VIDEO_SUBDIR = 'videos/';

/** Extensions we actively try to support (others may still work after copy). */
const KNOWN_VIDEO_EXT = new Set([
  'mp4',
  'mov',
  'm4v',
  '3gp',
  'webm',
  'mkv',
  'avi',
]);

export type VideoImportResult =
  | {
      success: true;
      localUri: string;
      originalUri: string;
      filename: string;
      mimeType?: string;
      fileSize?: number;
      duration?: number;
    }
  | {
      success: false;
      originalUri?: string;
      reason:
        | 'permission_denied'
        | 'missing_uri'
        | 'copy_failed'
        | 'file_not_found'
        | 'empty_file'
        | 'unsupported_format'
        | 'cloud_file_unavailable'
        | 'unknown';
      message: string;
      debug?: unknown;
    };

export type NormalizedVideoUri = {
  uri: string;
  suggestedName: string | null;
  mimeType: string | null;
  durationMs: number | null;
  fileSize: number | null;
};

function devLog(...args: unknown[]) {
  if (isExpoDevVerboseMediaDebug()) {
    console.log('[VideoImport]', ...args);
  }
}

function stripQueryAndHash(uri: string): string {
  let u = uri.trim();
  const q = u.indexOf('?');
  if (q >= 0) u = u.slice(0, q);
  const h = u.indexOf('#');
  if (h >= 0) u = u.slice(0, h);
  return u;
}

function extFromPath(pathPart: string): string | null {
  const base = pathPart.split('/').pop() ?? pathPart;
  const dot = base.lastIndexOf('.');
  if (dot < 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,8}$/i.test(ext) ? ext : null;
}

function extFromMime(mime: string | null | undefined): string | null {
  if (!mime) return null;
  const m = mime.toLowerCase().split(';')[0].trim();
  const map: Record<string, string> = {
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/x-m4v': 'm4v',
    'video/3gpp': '3gp',
    'video/webm': 'webm',
    'video/x-matroska': 'mkv',
    'video/x-msvideo': 'avi',
  };
  return map[m] ?? null;
}

/**
 * Normalize picker asset into a stable source URI and metadata (handles spaces, strips query for naming).
 */
export function normalizeVideoUri(asset: ImagePickerAsset | null | undefined): NormalizedVideoUri | null {
  if (!asset) return null;
  const raw = typeof asset.uri === 'string' ? asset.uri.trim() : '';
  if (!raw) return null;

  const pathForExt = stripQueryAndHash(raw);
  const name =
    typeof asset.fileName === 'string' && asset.fileName.trim() ? asset.fileName.trim() : null;
  const mimeType =
    typeof asset.mimeType === 'string' && asset.mimeType.trim() ? asset.mimeType.trim() : null;
  const durationMs =
    typeof asset.duration === 'number' && Number.isFinite(asset.duration) && asset.duration > 0
      ? asset.duration
      : null;
  const fileSize =
    typeof asset.fileSize === 'number' && Number.isFinite(asset.fileSize) && asset.fileSize > 0
      ? asset.fileSize
      : null;

  return {
    uri: raw,
    suggestedName: name,
    mimeType,
    durationMs,
    fileSize,
  };
}

/**
 * Safe filename under videos/: random prefix + sanitized base + valid extension (default .mp4).
 */
export function createSafeVideoFilename(asset: ImagePickerAsset): string {
  const norm = normalizeVideoUri(asset);
  const rnd = Math.random().toString(36).slice(2, 10);
  const ts = Date.now();

  let ext: string | null = null;
  if (norm?.suggestedName) {
    const m = /\.([a-z0-9]{1,8})$/i.exec(norm.suggestedName);
    if (m) ext = m[1].toLowerCase();
  }
  if (!ext && norm?.mimeType) {
    ext = extFromMime(norm.mimeType);
  }
  if (!ext && norm?.uri) {
    ext = extFromPath(stripQueryAndHash(norm.uri));
  }
  if (!ext || !KNOWN_VIDEO_EXT.has(ext)) {
    ext = 'mp4';
  }

  let base = norm?.suggestedName
    ? norm.suggestedName.replace(/\.[a-z0-9]{1,8}$/i, '')
    : `video_${ts}`;
  base = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  if (!base.length) base = 'clip';
  base = base.slice(0, 80);

  return `${ts}_${rnd}_${base}.${ext}`;
}

function getVideosDir(): string | null {
  const base = FileSystem.documentDirectory;
  if (!base) return null;
  return `${base}${VIDEO_SUBDIR}`;
}

function isAlreadyInVideosFolder(uri: string): boolean {
  const dir = getVideosDir();
  return !!dir && uri.startsWith(dir);
}

/**
 * File existence and size for a URI (best-effort).
 */
export async function getVideoFileInfo(uri: string): Promise<{ exists: boolean; size: number; uri: string }> {
  const u = typeof uri === 'string' ? uri.trim() : '';
  if (!u) return { exists: false, size: 0, uri: '' };
  try {
    const info = await FileSystem.getInfoAsync(u);
    const exists = !!info.exists && (info as { isDirectory?: boolean }).isDirectory !== true;
    const size =
      info.exists && 'size' in info && typeof info.size === 'number' && Number.isFinite(info.size)
        ? Math.max(0, info.size)
        : 0;
    return { exists, size, uri: u };
  } catch {
    return { exists: false, size: 0, uri: u };
  }
}

/**
 * Remove a failed destination file (ignore errors).
 */
export async function cleanupFailedImport(path: string | null | undefined): Promise<void> {
  if (!path || typeof path !== 'string') return;
  try {
    await FileSystem.deleteAsync(path, { idempotent: true });
  } catch {
    /* ignore */
  }
}

function classifyCopyError(err: unknown): Extract<VideoImportResult, { success: false }>['reason'] {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = msg.toLowerCase();
  if (/permission|denied|not authorized|eacces/i.test(msg)) return 'permission_denied';
  if (/icloud|cloud|nsitemprovider|not.*download|fileprovider|no such file/i.test(msg)) {
    return 'cloud_file_unavailable';
  }
  if (/unsupported|cannot.*open|format|codec|mime/i.test(msg)) return 'unsupported_format';
  if (/enoent|file not found|does not exist/i.test(lower)) return 'file_not_found';
  return 'copy_failed';
}

/**
 * Ensure `uri` exists as a readable non-empty file under `documentDirectory/videos/` when possible.
 * If `uri` is already there and valid, returns it without re-copying.
 */
export async function ensureLocalVideoFile(
  uri: string,
  filename?: string | null,
): Promise<VideoImportResult> {
  const trimmed = typeof uri === 'string' ? uri.trim() : '';
  if (!trimmed) {
    return {
      success: false,
      reason: 'missing_uri',
      message: 'No video URI was provided.',
    };
  }

  const synthetic = {
    uri: trimmed,
    width: 0,
    height: 0,
    fileName: filename ?? undefined,
    type: 'video' as const,
  } as ImagePickerAsset;

  return importVideoToLocalStorage(synthetic);
}

/**
 * Full import from an ImagePicker asset into app `videos/` folder.
 */
export async function importVideoToLocalStorage(asset: ImagePickerAsset): Promise<VideoImportResult> {
  const norm = normalizeVideoUri(asset);
  if (!norm?.uri) {
    return {
      success: false,
      reason: 'missing_uri',
      message: 'The picker did not return a video address.',
    };
  }

  const originalUri = asset.uri;
  const sourceUri = norm.uri;
  devLog('import start', { sourcePrefix: sourceUri.slice(0, 120), suggestedName: norm.suggestedName });

  const videoDir = getVideosDir();
  if (!videoDir) {
    return {
      success: false,
      originalUri,
      reason: 'unknown',
      message: 'App storage is not available on this platform.',
    };
  }

  const pathPart = stripQueryAndHash(sourceUri);
  const extGuess = extFromPath(pathPart) ?? extFromMime(norm.mimeType);
  if (extGuess && !KNOWN_VIDEO_EXT.has(extGuess)) {
    devLog('unusual extension, still attempting import', extGuess);
  }

  /** Already a stable file in our videos folder */
  if (isAlreadyInVideosFolder(sourceUri)) {
    const info = await getVideoFileInfo(sourceUri);
    if (info.exists && info.size > 0) {
      const filename = sourceUri.split('/').pop() ?? 'video.mp4';
      devLog('already in videos/', filename, info.size);
      return {
        success: true,
        localUri: sourceUri,
        originalUri,
        filename,
        mimeType: norm.mimeType ?? undefined,
        fileSize: info.size,
        duration: norm.durationMs ?? undefined,
      };
    }
  }

  await FileSystem.makeDirectoryAsync(videoDir, { intermediates: true });

  const filename = createSafeVideoFilename(asset);
  const destinationUri = `${videoDir}${filename}`;

  /** Same file path — nothing to do */
  if (sourceUri === destinationUri) {
    const info = await getVideoFileInfo(destinationUri);
    if (info.exists && info.size > 0) {
      return {
        success: true,
        localUri: destinationUri,
        originalUri,
        filename,
        mimeType: norm.mimeType ?? undefined,
        fileSize: info.size,
        duration: norm.durationMs ?? undefined,
      };
    }
  }

  try {
    await FileSystem.copyAsync({ from: sourceUri, to: destinationUri });
    devLog('copyAsync ok', destinationUri.slice(-60));
  } catch (e) {
    devLog('copyAsync failed', e);
    const direct = await getVideoFileInfo(sourceUri);
    if (direct.exists && direct.size > 0) {
      /** Use picker URI in place (thumbnails / AV often still read it on device). */
      devLog('fallback: use source URI in place', direct.size);
      return {
        success: true,
        localUri: sourceUri,
        originalUri,
        filename: pathPart.split('/').pop() ?? filename,
        mimeType: norm.mimeType ?? undefined,
        fileSize: direct.size,
        duration: norm.durationMs ?? undefined,
      };
    }

    await cleanupFailedImport(destinationUri);

    const reason = classifyCopyError(e);
    const cloud = reason === 'cloud_file_unavailable';
    return {
      success: false,
      originalUri,
      reason,
      message: cloud
        ? 'This video appears to be stored in cloud storage and could not be downloaded locally. Open it once in your gallery, then try again.'
        : reason === 'permission_denied'
          ? 'Storage access was denied while copying the clip to the local folder.'
          : 'The app could not copy this clip to its local folder. Please try again or select another version.',
      debug: e,
    };
  }

  const after = await getVideoFileInfo(destinationUri);
  if (!after.exists) {
    await cleanupFailedImport(destinationUri);
    return {
      success: false,
      originalUri,
      reason: 'file_not_found',
      message: 'The clip was not found in the local folder after copy. Try selecting it again.',
    };
  }
  if (after.size <= 0) {
    await cleanupFailedImport(destinationUri);
    return {
      success: false,
      originalUri,
      reason: 'empty_file',
      message: 'The clip in the local folder appears empty or unreadable.',
    };
  }

  return {
    success: true,
    localUri: destinationUri,
    originalUri,
    filename,
    mimeType: norm.mimeType ?? undefined,
    fileSize: after.size,
    duration: norm.durationMs ?? undefined,
  };
}

/** User-facing string for a failed import `reason` (for alerts). */
export function userMessageForVideoImportReason(
  reason: Extract<VideoImportResult, { success: false }>['reason'],
): string {
  switch (reason) {
    case 'permission_denied':
      return 'Video permission was denied. The app needs access to copy clips into its local folder. Please allow media access and try again.';
    case 'cloud_file_unavailable':
      return 'This video appears to be stored in cloud storage and could not be downloaded locally. Open it once in your gallery, then try again.';
    case 'unsupported_format':
      return 'This video format may not be supported on this device. Try MP4, MOV, or 3GP.';
    case 'copy_failed':
      return 'The app could not copy this clip to its local folder. Please try again or pick another version of the file.';
    case 'empty_file':
      return 'The clip in the local folder appears empty or unreadable. Try selecting the video again.';
    case 'file_not_found':
      return 'The video file could not be found. Pick the clip again.';
    case 'missing_uri':
      return 'No video was selected. Please try again.';
    default:
      return 'Something went wrong while copying the clip to the local folder. Please try again.';
  }
}

/** Encode error for `friendlyVideoAnalysisError` / pipeline (`reason` is machine-readable). */
export function formatVideoImportPipelineError(result: Extract<VideoImportResult, { success: false }>): string {
  return `VIDEO_IMPORT_FAILED|${result.reason}|${result.message}`;
}
