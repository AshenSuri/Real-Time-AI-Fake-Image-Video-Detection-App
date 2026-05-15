/**
 * Downscale frames to max 224×224 (fit inside box, preserve aspect ratio) before model inference.
 */

import { Image } from 'react-native';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

export const FRAME_MODEL_MAX = 224;

/**
 * @param {string} frameUri
 * @returns {Promise<string>} New JPEG URI (caller should delete after use)
 */
export async function resizeFrameForModel(frameUri) {
  const max = FRAME_MODEL_MAX;

  let w = max;
  let h = max;
  try {
    const dims = await new Promise((resolve, reject) => {
      Image.getSize(
        frameUri,
        (width, height) => resolve({ width, height }),
        (e) => reject(e),
      );
    });
    w = dims.width;
    h = dims.height;
  } catch {
    /** Web blob thumbnails / uncommon URIs sometimes lack RN image metadata — constrain by width only. */
    try {
      const { uri } = await manipulateAsync(frameUri, [{ resize: { width: max } }], {
        compress: 0.72,
        format: SaveFormat.JPEG,
      });
      return uri;
    } catch {
      return frameUri;
    }
  }

  const scale = Math.min(max / Math.max(w, 1), max / Math.max(h, 1), 1);
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));

  try {
    const { uri } = await manipulateAsync(
      frameUri,
      [{ resize: { width: tw, height: th } }],
      {
        compress: 0.72,
        format: SaveFormat.JPEG,
      },
    );
    return uri;
  } catch {
    /** Last resort: classify on the extractor output as-is rather than failing the whole pipeline. */
    return frameUri;
  }
}
