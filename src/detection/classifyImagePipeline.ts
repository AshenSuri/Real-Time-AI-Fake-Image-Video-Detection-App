/**
 * Image classification priority (API-first):
 * 1. Cloud — `EXPO_PUBLIC_API_BASE_URL` + `POST /api/predict-image` (see `backendApiService`).
 * 2. Local TFLite — same dev build that loads `react-native-fast-tflite` (optional).
 * 3. Simulation — deterministic random demo when both above fail or cloud URL is unset.
 *
 * Preprocessing (`uriToModelInputFloat32`, etc.) is only used on the local TFLite path; unchanged here.
 */

import { getResolvedApiBaseUrl } from '../config/apiBaseUrl';
import { predictImageFromLocalUri } from '../services/backendApiService';
import type { ImageClassificationResult } from './DetectionEngineInterface';
import { finalizeImageClassification } from './classificationUtils';
import { localDetectFrame } from './localDetectFrame';

export type ClassifyImagePipelineDeps = {
  /** Classify via bundled native TFLite; return null if unavailable. */
  classifyTflite: ((localUri: string) => Promise<ImageClassificationResult>) | null;
  classifySimulation: (localUri: string) => Promise<ImageClassificationResult>;
};

function withLocalSource(
  r: ImageClassificationResult,
  source: 'local_tflite' | 'simulation',
): ImageClassificationResult {
  return { ...r, source };
}

export type ClassifyImagePipelineOptions = {
  /**
   * When set (e.g. video frames): cap cloud vision wait so `/api/predict-image` cannot block multi-minute
   * calls while the outer `processVideoFast` budget burns — fallbacks still run.
   */
  cloudAttemptTimeoutMs?: number;
  /**
   * When false, skips cloud `/api/predict-image` entirely (Delulu not running — see AppStoreContext).
   * Local TFLite / simulation still run.
   */
  allowCloudInference?: boolean;
};

export async function classifyImageWithPipeline(
  localUri: string,
  deps: ClassifyImagePipelineDeps,
  options?: ClassifyImagePipelineOptions,
): Promise<ImageClassificationResult> {
  const cloudCap = options?.cloudAttemptTimeoutMs;
  const allowCloud = options?.allowCloudInference !== false;

  const cloudBase = getResolvedApiBaseUrl();
  if (cloudBase && allowCloud) {
    try {
      const cloudPromise = predictImageFromLocalUri(localUri);

      const cloudResult =
        typeof cloudCap === 'number' && cloudCap > 0
          ? await Promise.race([
              cloudPromise,
              new Promise<never>((_, rej) =>
                setTimeout(() => rej(new Error('CLOUD_ATTEMPT_TIMEOUT')), cloudCap),
              ),
            ])
          : await cloudPromise;

      return finalizeImageClassification(cloudResult);
    } catch (e) {
      if (__DEV__) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes('Server configuration error')) {
          console.info(
            '[classifyImagePipeline] Cloud unavailable: set OPENAI_API_KEY (recommended), OPENROUTER_API_KEY, or GEMINI_API_KEY in server/.env and restart the backend (see server/.env.example). Using on-device fallback.',
          );
        } else {
          console.warn('[classifyImagePipeline] Cloud inference failed, trying fallback:', msg);
        }
      }
    }
  } else if (__DEV__) {
    if (!allowCloud) {
      console.info('[classifyImagePipeline] Cloud skipped (Delulu not active); using on-device fallbacks.');
    } else {
      console.info('[classifyImagePipeline] EXPO_PUBLIC_API_BASE_URL unset — skipping cloud, using fallbacks.');
    }
  }

  const localFrame = await localDetectFrame(localUri);
  if (localFrame) {
    return finalizeImageClassification(withLocalSource(localFrame, 'local_tflite'));
  }

  if (deps.classifyTflite) {
    try {
      const local = await deps.classifyTflite(localUri);
      return finalizeImageClassification(withLocalSource(local, 'local_tflite'));
    } catch (e) {
      if (__DEV__) {
        console.warn('[classifyImagePipeline] Local TFLite failed, using simulation:', e);
      }
    }
  }

  const sim = await deps.classifySimulation(localUri);
  return finalizeImageClassification(withLocalSource(sim, 'simulation'));
}
