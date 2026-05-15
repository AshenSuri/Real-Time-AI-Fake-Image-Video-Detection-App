/**
 * Web (Expo): no supported local video frame decoder in JS without heavy WASM (FFmpeg.js) or a
 * backend. This stub keeps a single replacement point (`extractFramesFromVideo`) for dev builds /
 * native modules.
 *
 * To implement: decode with FFmpeg.wasm under a Worker, dump JPEGs under `documentDirectory` or
 * blob URLs compatible with `classifyImage`, then map to `{ uri, timestampMs }`.
 */

/**
 * @param {string} _videoUri
 * @param {{ durationMs?: number; intervalMs?: number; maxFrames?: number }} [_options]
 * @returns {Promise<{ uri: string; timestampMs: number }[]>}
 */
export async function extractFramesFromVideo(_videoUri, _options) {
  throw new Error(
    'VIDEO_FRAMES_UNAVAILABLE_WEB: Frame extraction runs on device with expo-video-thumbnails (see extractFramesFromVideo.native.js).',
  );
}
