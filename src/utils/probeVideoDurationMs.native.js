/**
 * Native: derive durationMillis via a headless expo-video player (no expo-av).
 * Each URI probe is capped so a bad/hanging decode cannot block video pipelines indefinitely.
 */

import { createVideoPlayer } from 'expo-video';

/** @param {number} ms @returns {Promise<void>} */
function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * @param {string | string[]} uris
 * @returns {string[]}
 */
function normalizeUriList(uris) {
  if (Array.isArray(uris)) return uris.filter((u) => typeof u === 'string' && u.length > 0);
  if (typeof uris === 'string' && uris) return [uris];
  return [];
}

/**
 * @param {import('expo-video').VideoPlayer} player
 * @param {number} timeoutMs
 * @returns {Promise<boolean>}
 */
function waitUntilReadyOrError(player, timeoutMs) {
  if (player.status === 'readyToPlay') return Promise.resolve(true);
  if (player.status === 'error') return Promise.resolve(false);
  return new Promise((resolve) => {
    let finished = false;
    const finish = (ok) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        sub.remove();
      } catch {
        /* noop */
      }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const sub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') finish(true);
      else if (status === 'error') finish(false);
    });
    if (player.status === 'readyToPlay') finish(true);
    else if (player.status === 'error') finish(false);
  });
}

/**
 * @param {string} uri
 * @returns {Promise<number | null>}
 */
async function probeOneUri(uri) {
  let player = null;
  try {
    player = createVideoPlayer(uri);
    const ok = await waitUntilReadyOrError(player, 4500);
    if (!ok) return null;
    const sec = player.duration;
    if (typeof sec === 'number' && Number.isFinite(sec) && sec > 0.25) {
      return Math.round(sec * 1000);
    }
  } catch {
    // unsupported source or permission
  } finally {
    if (player) {
      try {
        player.release();
      } catch {
        /* noop */
      }
    }
  }
  return null;
}

/**
 * @param {string | string[]} uris Tried in order (or a single URI string)
 * @returns {Promise<number | null>}
 */
export async function probeVideoDurationMs(uris) {
  const list = normalizeUriList(uris);
  for (const uri of list) {
    /** Wall-clock guard: first resolution wins — late completion still releases the player. */
    const hit = await Promise.race([probeOneUri(uri), delay(4500).then(() => null)]);
    if (hit != null && Number.isFinite(hit) && hit > 250) {
      return hit;
    }
  }
  return null;
}
