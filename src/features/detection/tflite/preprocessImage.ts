/**
 * Matches training: 224×224, RGB, then Rescaling(1./127.5, offset=-1):
 *   normalized = pixel_0_255 / 127.5 - 1   → range [-1, 1]
 *
 * We resize with both width and height 224 (expo scales to that box; same as common square resize in training).
 * Decoded JPEG/RGBA yields R,G,B in [0,255]; we do not swap to BGR (TF MobileNetV2 default is RGB).
 * Output layout: row-major NHWC flattened [H×W×3] = [224×224×3] float32.
 */

import { Buffer } from 'buffer';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import { decode as decodeJpeg } from 'jpeg-js';

export const MODEL_INPUT_SIZE = 224;

const FLOATS_PER_PIXEL = 3;

function base64ToUint8Array(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

/** NHWC float32 [H*W*3] row-major RGB, values in [-1, 1]. */
export async function uriToModelInputFloat32(localUri: string): Promise<Float32Array> {
  let resizedUri: string;
  try {
    const manipulated = await manipulateAsync(
      localUri,
      [{ resize: { width: MODEL_INPUT_SIZE, height: MODEL_INPUT_SIZE } }],
      { compress: 1, format: SaveFormat.JPEG },
    );
    resizedUri = manipulated.uri;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Image preprocessing failed: resize (${msg})`);
  }

  let base64: string;
  try {
    base64 = await FileSystem.readAsStringAsync(resizedUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Image preprocessing failed: read file (${msg})`);
  }

  let bytes: Uint8Array;
  try {
    bytes = base64ToUint8Array(base64);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Image preprocessing failed: base64 decode (${msg})`);
  }

  let decoded: { width: number; height: number; data: Uint8Array };
  try {
    decoded = decodeJpeg(bytes, { useTArray: true }) as { width: number; height: number; data: Uint8Array };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Image preprocessing failed: JPEG decode (${msg})`);
  }

  const { width, height, data } = decoded;
  if (width !== MODEL_INPUT_SIZE || height !== MODEL_INPUT_SIZE) {
    throw new Error(
      `Image preprocessing failed: expected ${MODEL_INPUT_SIZE}×${MODEL_INPUT_SIZE}, got ${width}×${height}`,
    );
  }

  const out = new Float32Array(MODEL_INPUT_SIZE * MODEL_INPUT_SIZE * FLOATS_PER_PIXEL);
  let o = 0;
  // RGBA from jpeg-js: indices 0,1,2 = R,G,B (same order as tf.keras.layers.Rescaling on RGB images).
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]! / 127.5 - 1;
    const g = data[i + 1]! / 127.5 - 1;
    const b = data[i + 2]! / 127.5 - 1;
    out[o++] = r;
    out[o++] = g;
    out[o++] = b;
  }
  return out;
}
