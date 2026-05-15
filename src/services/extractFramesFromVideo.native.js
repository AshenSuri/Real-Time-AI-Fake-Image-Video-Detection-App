/**
 * Native (iOS / Android): JPEG thumbnails at time offsets via expo-video-thumbnails.
 *
 * Managed Expo: no FFmpeg. For pixel-accurate frame decode or arbitrary FPS, swap this module
 * in a dev client (e.g. FFmpeg Kit / custom native extractor) behind the same export name.
 */

import * as VideoThumbnails from 'expo-video-thumbnails';

/** Sample at most once per second, capped at 10 frames total (performance spec). */
const DEFAULT_INTERVAL_MS = 1000;
const DEFAULT_MAX_FRAMES = 10;
const MAX_VIDEO_MS = 10 * 60 * 1000;

/**
 * @param {string} videoUri
 * @param {{ durationMs?: number; intervalMs?: number; maxFrames?: number }} [options]
 * @returns {Promise<{ uri: string; timestampMs: number }[]>}
 */
export async function extractFramesFromVideo(videoUri, options = {}) {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const maxFrames = Math.min(Math.max(options.maxFrames ?? DEFAULT_MAX_FRAMES, 1), 10);

  let durationMs = options.durationMs ?? 0;
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    durationMs = 30_000;
  }
  durationMs = Math.min(durationMs, MAX_VIDEO_MS);

  /** @type {number[]} */
  const times = [];
  for (let t = 0; t < durationMs && times.length < maxFrames; t += intervalMs) {
    times.push(Math.min(t, Math.max(0, durationMs - 50)));
  }
  if (times.length === 0) times.push(0);

  /** @type {{ uri: string; timestampMs: number }[]} */
  const frames = [];
  for (const time of times) {
    try {
      const { uri } = await VideoThumbnails.getThumbnailAsync(videoUri, {
        time,
        quality: 0.82,
      });
      if (uri) frames.push({ uri, timestampMs: time });
    } catch (e) {
      console.warn('[extractFramesFromVideo] thumbnail at', time, e);
    }
  }

  return frames;
}
