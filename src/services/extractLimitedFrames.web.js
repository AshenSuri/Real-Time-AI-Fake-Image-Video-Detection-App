/**
 * Expo web: <video> + canvas → JPEG blobs, max side 224 (matches model input).
 * Local/blob URLs skip crossOrigin so Chrome can decode gallery picks reliably.
 */

import { FRAME_MODEL_MAX } from '../utils/resizeFrameForModel';

function isBrowserDom() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function useCrossOrigin(uri) {
  return /^https?:\/\//i.test(uri);
}

/**
 * @param {HTMLVideoElement} video
 * @returns {Promise<string>} object URL for JPEG
 */
function rasterizeScaledJpeg(video) {
  const max = FRAME_MODEL_MAX;
  const vw = Math.max(1, video.videoWidth || 1);
  const vh = Math.max(1, video.videoHeight || 1);
  const scale = Math.min(max / vw, max / vh, 1);
  const tw = Math.max(1, Math.round(vw * scale));
  const th = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('No 2D canvas'));
  ctx.drawImage(video, 0, 0, tw, th);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('JPEG encode failed'));
          return;
        }
        resolve(URL.createObjectURL(blob));
      },
      'image/jpeg',
      0.74,
    );
  });
}

/**
 * @param {HTMLVideoElement} video
 * @param {number} tSec
 */
function seekTo(video, tSec) {
  return new Promise((resolve, reject) => {
    const tid = window.setTimeout(() => {
      video.removeEventListener('seeked', onSeeked);
      reject(new Error('Seek timed out'));
    }, 10000);

    const onSeeked = () => {
      window.clearTimeout(tid);
      resolve();
    };

    video.addEventListener('seeked', onSeeked, { once: true });

    try {
      video.currentTime = tSec;
    } catch (e) {
      window.clearTimeout(tid);
      video.removeEventListener('seeked', onSeeked);
      reject(e);
    }
  });
}

/**
 * @param {string} videoUri
 * @param {number} timeMs
 */
function extractOneWebFrame(videoUri, timeMs) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    if (useCrossOrigin(videoUri)) {
      video.crossOrigin = 'anonymous';
    }
    video.muted = true;
    video.setAttribute('playsinline', '');
    video.playsInline = true;
    video.preload = 'auto';

    const hardTimeout = window.setTimeout(() => {
      shutdown();
      reject(new Error('Video frame capture timed out'));
    }, 20000);

    const shutdown = () => {
      window.clearTimeout(hardTimeout);
      video.onerror = null;
      video.pause();
      try {
        video.removeAttribute('src');
        video.src = '';
        video.load();
      } catch {
        // ignore
      }
    };

    /** @param {string} blobUrl */
    const ok = (blobUrl) => {
      shutdown();
      resolve({ uri: blobUrl, timestampMs: timeMs });
    };

    const err = /** @param {unknown} e */ (e) => {
      shutdown();
      reject(e instanceof Error ? e : new Error(String(e)));
    };

    video.onerror = () => err(new Error('Video load error (codec/path)'));

    video.onloadedmetadata = () => {
      void (async () => {
        try {
          const dur =
            typeof video.duration === 'number' && Number.isFinite(video.duration)
              ? video.duration
              : 0;
          if (!(dur > 0)) {
            await seekTo(video, 0);
            const u = await rasterizeScaledJpeg(video);
            ok(u);
            return;
          }

          const margin = Math.max(1 / dur, Math.min(0.25, dur * 0.01));
          let tSec = Math.min(
            Math.max(margin * 2, timeMs / 1000),
            Math.max(margin * 2, dur - margin * 2),
          );

          try {
            await seekTo(video, tSec);
          } catch {
            await seekTo(video, Math.min(dur * 0.1, Math.max(0, dur - margin)));
          }

          const blobUrl = await rasterizeScaledJpeg(video);
          ok(blobUrl);
        } catch (e) {
          try {
            await seekTo(video, 0);
            const blobUrl = await rasterizeScaledJpeg(video);
            ok(blobUrl);
          } catch (e2) {
            err(e2 ?? e);
          }
        }
      })();
    };

    video.src = videoUri;
    try {
      video.load();
    } catch (e) {
      err(e);
    }
  });
}

/**
 * @param {string} videoUri
 * @param {number[]} timestampsMs
 * @returns {Promise<{ uri: string; timestampMs: number }[]>}
 */
export async function extractLimitedFrames(videoUri, timestampsMs) {
  if (!isBrowserDom()) {
    throw new Error('VIDEO_FRAMES_DOM_UNAVAILABLE');
  }

  /** @type {{ uri: string; timestampMs: number }[]} */
  const out = [];
  for (const raw of timestampsMs) {
    const t = Math.max(0, Math.floor(Number(raw)));
    try {
      const f = await extractOneWebFrame(videoUri, t);
      if (f?.uri) out.push(f);
    } catch (e) {
      console.warn('[extractLimitedFrames.web]', t, e);
    }
  }
  return out;
}
