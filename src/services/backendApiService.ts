/**
 * Cloud inference: POST `/api/predict-image` on the bundled Express backend (OpenRouter vision, keys server-side only).
 * No API keys are read in the mobile app for this flow.
 */

import { getResolvedApiBaseUrl } from '../config/apiBaseUrl';
import type {
  PredictVideoApiResponse,
} from '../features/video-detection/predictVideoApiTypes';
import type { AuthenticVideoVerificationResponse } from '../features/video-detection/authenticityVerificationTypes';
import type { ClientForensicVideoSummary } from '../features/video-detection/services/hybridForensicTypes';
import { parseVerifyVideoAuthenticityResponse } from '../features/video-detection/parseAuthenticVideoVerificationResponse';
import type { ImageClassificationResult } from '../detection/DetectionEngineInterface';
import {
  detectionResultDisplayLabel,
  normalizeConfidenceToPercent,
} from '../detection/classificationUtils';
import type { DetectionResult } from '../store/detectionStore';
import { fetchWithTimeoutRetry } from '../utils/fetchWithTimeout';
import { readLocalImageAsBase64 } from '../utils/readLocalImageBase64';
import { isExpoDevVerboseMediaDebug } from '../utils/expoDevVerboseMedia';
import { predictImage as predictImageStructured, predictVideoFrames, readApiErrorMessage, UNCERTAIN_MEDIA_COPY } from './aiDetectionApi';
import type { PredictImageApiSuccess } from './aiDetectionApi';

export { parsePredictVideoApiResponse, parsePredictVideoFrameResult } from './predictVideoApiParse';

export const CLOUD_PREDICT_IMAGE_TIMEOUT_MS = 180_000;
/** Slightly shorter default for sampled video frames (each frame = one vision call). */
export const CLOUD_PREDICT_VIDEO_FRAME_TIMEOUT_MS = 90_000;
/** Wall-clock ceiling for POST /api/predict-video (many sequential vision calls on server). */
export const CLOUD_PREDICT_VIDEO_BATCH_TIMEOUT_MS = 660_000;

async function fetchPostPredictVideo(
  url: string,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Sends sampled frame JPEGs to POST /api/predict-video (keys remain server-side).
 * @throws On network error, non-JSON, invalid body, or HTTP error.
 */
export async function predictVideoBatchFromFrames(
  frames: { frameIndex: number; timestampMs: number; localImageUri: string }[],
  signal?: AbortSignal,
  opts?: { videoId?: string; videoMetadata?: { durationMs?: number; aspectRatio?: string; fps?: string | number } },
): Promise<PredictVideoApiResponse> {
  if (isExpoDevVerboseMediaDebug()) {
    const base = getResolvedApiBaseUrl();
    console.log('[backendApiService] POST', base ? `${base}/api/predict-video` : '(no base)', 'frames=', frames.length);
  }
  const timeoutMs = Math.min(
    CLOUD_PREDICT_VIDEO_BATCH_TIMEOUT_MS,
    55_000 + frames.length * 52_000,
  );
  return predictVideoFrames(frames, {
    timeoutMs,
    signal,
    videoId: opts?.videoId,
    videoMetadata: opts?.videoMetadata,
  });
}

/**
 * Forensic-style "authentic camera capture" read from the same sampled frames (server-side keys).
 * Runs after screening when frames are available; failures should not block screening.
 */
export async function verifyVideoAuthenticityFromFrames(
  frames: { frameIndex: number; timestampMs: number; localImageUri: string }[],
  signal?: AbortSignal,
  opts?: {
    videoId?: string;
    videoMetadata?: { durationMs?: number; aspectRatio?: string; fps?: string | number };
    clientForensicSummary?: ClientForensicVideoSummary;
  },
): Promise<AuthenticVideoVerificationResponse> {
  const base = getResolvedApiBaseUrl();
  if (!base) {
    throw new Error('EXPO_PUBLIC_API_BASE_URL is not set; cloud inference is disabled.');
  }
  if (frames.length < 2) {
    throw new Error('VERIFY_VIDEO_AUTH_MIN_FRAMES');
  }
  const bodyFrames: { frameIndex: number; timestampMs: number; imageBase64: string; mimeType: string }[] = [];
  for (let i = 0; i < frames.length; i++) {
    const { base64, mimeType } = await readLocalImageAsBase64(frames[i].localImageUri);
    bodyFrames.push({
      frameIndex: frames[i].frameIndex,
      timestampMs: frames[i].timestampMs,
      imageBase64: base64,
      mimeType,
    });
  }
  const timeoutMs = Math.min(
    CLOUD_PREDICT_VIDEO_BATCH_TIMEOUT_MS,
    55_000 + frames.length * 52_000,
  );
  const url = `${base}/api/verify-video-authenticity`;
  if (isExpoDevVerboseMediaDebug()) {
    console.log('[backendApiService] POST', url, 'frames=', frames.length);
  }
  const body: {
    videoId?: string;
    videoMetadata?: { durationMs?: number; aspectRatio?: string; fps?: string | number };
    frames: { frameIndex: number; timestampMs: number; imageBase64: string; mimeType: string }[];
    clientForensicSummary?: ClientForensicVideoSummary;
  } = { frames: bodyFrames };
  if (opts?.videoId && typeof opts.videoId === 'string' && opts.videoId.trim()) {
    body.videoId = opts.videoId.trim().slice(0, 80);
  }
  if (opts?.videoMetadata && typeof opts.videoMetadata === 'object') {
    const vm = opts.videoMetadata;
    const meta: { durationMs?: number; aspectRatio?: string; fps?: string | number } = {};
    if (typeof vm.durationMs === 'number' && Number.isFinite(vm.durationMs) && vm.durationMs >= 0) {
      meta.durationMs = Math.round(vm.durationMs);
    }
    if (typeof vm.aspectRatio === 'string' && vm.aspectRatio.trim()) {
      meta.aspectRatio = vm.aspectRatio.trim().slice(0, 32);
    }
    if (vm.fps != null && String(vm.fps).trim()) {
      meta.fps = typeof vm.fps === 'number' ? vm.fps : String(vm.fps).trim().slice(0, 24);
    }
    if (Object.keys(meta).length) body.videoMetadata = meta;
  }
  if (opts?.clientForensicSummary && typeof opts.clientForensicSummary === 'object') {
    body.clientForensicSummary = opts.clientForensicSummary;
  }
  const res = await fetchPostPredictVideo(url, body, timeoutMs, signal);
  const rawText = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(rawText) as unknown;
  } catch {
    throw new Error('VERIFY_VIDEO_AUTH_INVALID_JSON');
  }
  if (!res.ok) {
    const errMsg = readApiErrorMessage(data) ?? `HTTP ${res.status}`;
    if (res.status === 413) throw new Error('VERIFY_VIDEO_AUTH_PAYLOAD_TOO_LARGE');
    if (res.status === 502 || res.status === 503) throw new Error(`VERIFY_VIDEO_AUTH_UPSTREAM|${errMsg}`);
    throw new Error(errMsg);
  }
  const parsed = parseVerifyVideoAuthenticityResponse(data);
  if (!parsed) {
    throw new Error('VERIFY_VIDEO_AUTH_INVALID_RESPONSE');
  }
  return parsed;
}

type PredictImageLegacyResponse = {
  prediction?: {
    scope?: string;
    result?: string;
    confidence?: number;
    summary?: string;
  };
  explanation?: string;
};

/** Optional flat envelope if you align the backend to this shape. */
type PredictImageFlatResponse = {
  result?: string;
  confidence?: number;
  explanation?: string;
  source?: string;
  isAI?: boolean;
  reasoning?: string;
};

export function coerceApiResult(value: unknown): DetectionResult | null {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (s === 'authentic' || s === 'ai_generated' || s === 'uncertain') return s;
  return null;
}

function sanitizeExplanation(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const t = raw.trim();
  if (t.length > 8000) return `${t.slice(0, 8000)}…`;
  return t;
}

/** Extract `{ result, confidence, explanation }` from nested or flat JSON. */
export function parsePredictImageEnvelope(data: unknown): {
  result: DetectionResult;
  confidencePct: number;
  explanation: string;
} | null {
  const obj = data as PredictImageLegacyResponse & PredictImageFlatResponse;
  const flatResult = coerceApiResult(obj.result);
  const flatConf =
    typeof obj.confidence === 'number' ? normalizeConfidenceToPercent(obj.confidence) : null;
  const flatExp = sanitizeExplanation(obj.explanation);

  if (flatResult != null && flatConf != null) {
    return { result: flatResult, confidencePct: flatConf, explanation: flatExp };
  }

  const pr = obj.prediction;
  const nestedResult = coerceApiResult(pr?.result);
  const nestedConf =
    typeof pr?.confidence === 'number' ? normalizeConfidenceToPercent(pr.confidence) : null;
  const nestedExp = sanitizeExplanation(obj.explanation);

  const maybeBool = obj.isAI;
  if (typeof maybeBool === 'boolean') {
    const confPct =
      typeof obj.confidence === 'number'
        ? normalizeConfidenceToPercent(obj.confidence)
        : typeof nestedConf === 'number'
          ? nestedConf
          : 72;
    const reason =
      typeof obj.reasoning === 'string'
        ? sanitizeExplanation(obj.reasoning)
        : typeof nestedExp === 'string'
          ? nestedExp
          : '';
    const mergedExp =
      reason || (maybeBool ? 'Backend: frame flagged as AI/synthetic.' : 'Backend: frame assessed as authentic.');
    return {
      result: maybeBool ? 'ai_generated' : 'authentic',
      confidencePct: confPct,
      explanation: mergedExp,
    };
  }

  if (nestedResult != null && nestedConf != null) {
    return { result: nestedResult, confidencePct: nestedConf, explanation: nestedExp };
  }

  return null;
}

function toImageClassificationResult(
  parsed: {
    result: DetectionResult;
    confidencePct: number;
    explanation: string;
  },
  videoForensics?: ImageClassificationResult['videoFrameForensics'],
): ImageClassificationResult {
  return {
    label: detectionResultDisplayLabel(parsed.result),
    confidence: parsed.confidencePct,
    rawProbabilities: undefined,
    detectionResult: parsed.result,
    explanation: parsed.explanation || undefined,
    source: 'cloud_api',
    videoFrameForensics: videoForensics,
  };
}

function extractPredictVideoForensicsEnvelope(data: unknown): ImageClassificationResult['videoFrameForensics'] | undefined {
  const o = data as Record<string, unknown>;
  const frame_class = typeof o.frame_class === 'string' ? o.frame_class.trim() : undefined;
  const internal_class = typeof o.internal_class === 'string' ? o.internal_class.trim() : undefined;
  const detected_subject_type =
    typeof o.detected_subject_type === 'string' ? o.detected_subject_type.trim() : undefined;
  const cw = typeof o.compression_warning === 'string' ? o.compression_warning.trim() : undefined;
  let ai_probability_percent: number | undefined;
  if (typeof o.ai_probability_percent === 'number' && Number.isFinite(o.ai_probability_percent)) {
    ai_probability_percent = Math.max(0, Math.min(100, Math.round(o.ai_probability_percent)));
  }
  if (typeof o.isAI === 'boolean' && typeof o.confidence === 'number') {
    const c = normalizeConfidenceToPercent(o.confidence);
    ai_probability_percent = o.isAI ? c : 100 - c;
  }
  if (!frame_class && !internal_class && !detected_subject_type && ai_probability_percent === undefined && !cw) {
    return undefined;
  }
  return {
    frame_class,
    internal_class,
    detected_subject_type,
    ai_probability_percent,
    compression_warning: cw,
  };
}

function verdictToDetectionFromScreening(verdict: PredictImageApiSuccess['verdict']): DetectionResult {
  if (verdict === 'likely_ai_generated') return 'ai_generated';
  if (verdict === 'authentic') return 'authentic';
  return 'uncertain';
}

function imageScreeningToClassification(screening: PredictImageApiSuccess): ImageClassificationResult {
  const detectionResult = verdictToDetectionFromScreening(screening.verdict);
  const uncertainLead =
    screening.pipelineLabel === 'uncertain' || screening.verdict === 'inconclusive'
      ? `${UNCERTAIN_MEDIA_COPY}\n\n`
      : '';
  const reasonBlock =
    screening.reasoning?.length && screening.reasoning.some((r) => r.trim())
      ? ['Reasoning:', ...screening.reasoning.filter((r) => r.trim()).map((r) => `• ${r.trim()}`)].join('\n')
      : '';
  const artifactBlock =
    screening.detectedArtifacts?.length && screening.detectedArtifacts.some((r) => r.trim())
      ? ['Detected indicators:', ...screening.detectedArtifacts.filter((r) => r.trim()).map((r) => `• ${r.trim()}`)].join(
          '\n',
        )
      : '';
  const recommendationBlock =
    typeof screening.recommendation === 'string' && screening.recommendation.trim()
      ? `Recommendation:\n${screening.recommendation.trim()}`
      : '';
  const explanation =
    uncertainLead +
    (screening.explanation?.trim() ||
      [
        screening.summary,
        reasonBlock,
        artifactBlock,
        recommendationBlock,
        screening.riskFactors.length ? `Risk factors: ${screening.riskFactors.join('; ')}` : '',
        screening.limitations.length ? `Limitations: ${screening.limitations.join('; ')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'));
  return {
    label: detectionResultDisplayLabel(detectionResult),
    confidence: Math.round(screening.confidence * 100),
    rawProbabilities: undefined,
    detectionResult,
    explanation: explanation || undefined,
    source: 'cloud_api',
    cloudImageScreening: {
      verdict: screening.verdict,
      confidence01: screening.confidence,
      summary: screening.summary,
      riskFactors: screening.riskFactors,
      authenticitySignals: screening.authenticitySignals,
      limitations: screening.limitations,
      model: screening.model,
      pipelineLabel: screening.pipelineLabel,
      fakeProbability: screening.fakeProbability,
      realProbability: screening.realProbability,
      reasoning: screening.reasoning,
      detectedArtifacts: screening.detectedArtifacts,
      recommendation: screening.recommendation,
      displayLabel: screening.displayLabel,
    },
  };
}

/**
 * Runs cloud vision classification. Throws if the base URL is unset, the request fails, or the response is unusable.
 */
export async function predictImageFromLocalUri(localImageUri: string): Promise<ImageClassificationResult> {
  if (!getResolvedApiBaseUrl()) {
    throw new Error('EXPO_PUBLIC_API_BASE_URL is not set; cloud inference is disabled.');
  }

  if (isExpoDevVerboseMediaDebug()) {
    const base = getResolvedApiBaseUrl();
    console.log('[backendApiService] POST', base ? `${base}/api/predict-image` : '', 'via aiDetectionApi');
  }

  try {
    const screening = await predictImageStructured(localImageUri, { timeoutMs: CLOUD_PREDICT_IMAGE_TIMEOUT_MS });
    return imageScreeningToClassification(screening);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      label: detectionResultDisplayLabel('uncertain'),
      confidence: 0,
      detectionResult: 'uncertain',
      explanation: `${UNCERTAIN_MEDIA_COPY}\n\nCloud analysis could not complete: ${msg}`,
      source: 'cloud_api',
    };
  }
}

/**
 * Same vision model as `/api/predict-image`, explicit route for video frame pipelines / logging.
 */
export async function predictVideoFrameFromLocalUri(localImageUri: string): Promise<ImageClassificationResult> {
  const base = getResolvedApiBaseUrl();
  if (!base) {
    throw new Error('EXPO_PUBLIC_API_BASE_URL is not set; cloud inference is disabled.');
  }

  const { base64, mimeType } = await readLocalImageAsBase64(localImageUri);
  const url = `${base}/api/predict-video-frame`;

  const res = await fetchWithTimeoutRetry(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: base64, mimeType }),
    },
    { timeoutMs: CLOUD_PREDICT_VIDEO_FRAME_TIMEOUT_MS, retries: 2, retryDelayMs: 900 },
  );

  const rawText = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(rawText) as unknown;
  } catch {
    throw new Error('Cloud API returned non-JSON body.');
  }

  if (!res.ok) {
    const errMsg = readApiErrorMessage(data) ?? `HTTP ${res.status}`;
    throw new Error(errMsg);
  }

  const parsed = parsePredictImageEnvelope(data);
  if (!parsed) {
    throw new Error('Cloud API response missing result or confidence.');
  }

  return toImageClassificationResult(parsed, extractPredictVideoForensicsEnvelope(data));
}
