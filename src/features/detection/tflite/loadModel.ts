/**
 * Loads bundled deepfake TFLite asset. Uses dynamic import so Expo Go never evaluates
 * react-native-fast-tflite (requires Nitro native binaries) unless this runs.
 */

import type { TfliteModel } from 'react-native-fast-tflite';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro asset module
const MODEL_SOURCE = require('../../../../assets/models/deepfake_detector_optimized.tflite') as number;

export async function loadDeepfakeTfliteModel(): Promise<TfliteModel> {
  try {
    const { loadTensorflowModel } = await import('react-native-fast-tflite');
    return await loadTensorflowModel(MODEL_SOURCE, []);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(`TFLite model load failed: ${message}`);
  }
}
