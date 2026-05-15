/**
 * Downscale extracted video frames before running the classifier to reduce latency and memory.
 * TFLite / cloud backends may resize again internally; this step keeps inputs moderate (max width 512).
 */

import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

/** @type {number} Max width in px; height scales proportionally. */
export const FRAME_RESIZE_MAX_WIDTH = 512;

/**
 * @param {string} localUri file:// or content URI readable by expo-image-manipulator
 * @returns {Promise<string>} URI of a new temporary JPEG (caller may delete after use)
 */
export async function resizeFrameForDetection(localUri) {
  const { uri } = await manipulateAsync(localUri, [{ resize: { width: FRAME_RESIZE_MAX_WIDTH } }], {
    /** Moderate JPEG — smaller payloads for cloud vision without starving detail. */
    compress: 0.76,
    format: SaveFormat.JPEG,
  });
  return uri;
}
