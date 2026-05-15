/**
 * Native: JPEG thumbnails at explicit timestamps via expo-video-thumbnails.
 * Retries alternate times when a seek point fails (DRM/keyframes/short clips).
 * Per-thumbnail timeout avoids hangs on unsupported or pathological decodes.
 */

import * as VideoThumbnails from 'expo-video-thumbnails';

/** Wall-clock cap for one thumbnail decode (ms). */
const THUMBNAIL_TIMEOUT_MS = 22_000;

/**
 * @template T
 * @param {Promise<T>} p
 * @param {number} ms
 * @param {string} label
 * @returns {Promise<T>}
 */
function withTimeoutMs(p, ms, label) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * @param {string} videoUri
 * @param {number[]} timestampsMs
 * @returns {Promise<{ uri: string; timestampMs: number }[]>}
 */
export async function extractLimitedFrames(videoUri, timestampsMs) {
  /** @type {{ uri: string; timestampMs: number }[]} */
  const frames = [];

  for (const raw of timestampsMs) {
    const base = Math.max(0, Math.floor(Number(raw)));
    const fallbacks = uniqNonNeg([base, Math.max(0, base - 500), Math.max(0, base - 200), 1, 0]);

    let got = null;
    for (const time of fallbacks) {
      try {
        const { uri } = await withTimeoutMs(
          VideoThumbnails.getThumbnailAsync(videoUri, {
            time,
            /** @type {number} expo expects 0–1 */
            quality: 0.64,
          }),
          THUMBNAIL_TIMEOUT_MS,
          'THUMBNAIL',
        );
        if (uri) {
          got = { uri, timestampMs: base };
          break;
        }
      } catch (e) {
        console.warn('[extractLimitedFrames]', String(videoUri).slice(0, 48), 't=', time, e);
      }
    }
    if (got) frames.push(got);
  }

  return frames;
}

/** @param {number[]} vals */
function uniqNonNeg(vals) {
  const seen = new Set();
  const out = [];
  for (const v of vals) {
    const x = Math.max(0, Math.floor(Number(v)));
    const k = `${x}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}
