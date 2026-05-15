/**
 * Central HTTP client for the ai-fake-detection backend (OpenAI keys stay server-side).
 * Uses EXPO_PUBLIC_API_BASE_URL only — never OpenAI keys in the app bundle.
 */

import { getResolvedApiBaseUrl } from '../config/apiBaseUrl';
import type { PredictVideoApiResponse } from '../features/video-detection/predictVideoApiTypes';
import { parsePredictVideoApiResponse } from './predictVideoApiParse';
import { readLocalImageAsBase64 } from '../utils/readLocalImageBase64';
import { fetchWithTimeoutRetry } from '../utils/fetchWithTimeout';

const DEFAULT_TIMEOUT_MS = 180_000;
const VIDEO_BATCH_TIMEOUT_MS = 660_000;

export type ImageScreeningVerdict = 'authentic' | 'suspicious' | 'likely_ai_generated' | 'inconclusive';

export type ImagePipelineLabel = 'real' | 'ai_generated' | 'uncertain';

export type PredictImageApiSuccess = {
  success: true;
  type: 'image';
  /** Structured three-way label from the server pipeline (0.65 probability thresholds). */
  pipelineLabel?: ImagePipelineLabel;
  fakeProbability?: number;
  realProbability?: number;
  reasoning?: string[];
  detectedArtifacts?: string[];
  provider?: string;
  processingTimeMs?: number;
  verdict: ImageScreeningVerdict;
  /** Model certainty 0–1 (not “accuracy”). */
  confidence: number;
  summary: string;
  riskFactors: string[];
  authenticitySignals: string[];
  limitations: string[];
  model: string;
  result?: string;
  explanation?: string;
  prediction?: { scope?: string; result?: string; confidence?: number; summary?: string };
  displayLabel?: string;
  recommendation?: string;
};

export function readApiErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const o = data as Record<string, unknown>;
  if (typeof o.error === 'string') return o.error;
  const e = o.error;
  if (e && typeof e === 'object') {
    const box = e as { message?: string; code?: string };
    if (typeof box.message === 'string' && box.message.trim()) return box.message.trim();
    if (typeof box.code === 'string' && box.code.trim()) return box.code.trim();
  }
  return null;
}

/** Structured `{ success: false, error: { code, message } }` from vision routes. */
export function readApiErrorCode(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const e = (data as Record<string, unknown>).error;
  if (e && typeof e === 'object' && typeof (e as { code?: string }).code === 'string') {
    return (e as { code: string }).code.trim();
  }
  return null;
}

export type HealthResponse = {
  ok: boolean;
  openaiConfigured: boolean;
  openrouterConfigured?: boolean;
  geminiConfigured?: boolean;
  visionProvider?: string;
  model: string;
};

export async function checkApiHealth(timeoutMs = 12_000): Promise<HealthResponse | null> {
  const base = getResolvedApiBaseUrl();
  if (!base) return null;
  const url = `${base}/api/health`;
  try {
    const res = await fetchWithTimeoutRetry(url, { method: 'GET' }, { timeoutMs, retries: 1, retryDelayMs: 400 });
    const raw = await res.text();
    let data: unknown;
    try {
      data = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
    if (!data || typeof data !== 'object') return null;
    const o = data as Record<string, unknown>;
    if (o.ok !== true) return null;
    return {
      ok: true,
      openaiConfigured: o.openaiConfigured === true,
      openrouterConfigured: o.openrouterConfigured === true,
      geminiConfigured: o.geminiConfigured === true,
      visionProvider: typeof o.visionProvider === 'string' ? o.visionProvider : undefined,
      model: typeof o.model === 'string' ? o.model : '',
    };
  } catch {
    return null;
  }
}

/** Human-visible copy when the pipeline refuses a strong fake/real call. */
export const UNCERTAIN_MEDIA_COPY = 'Result uncertain — this media requires manual review.';

function strArrOpt(v: unknown, cap: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, cap);
}

/** Accept API `reasoning` as string[] or newline-separated string. */
function reasoningFromApi(v: unknown, cap: number): string[] {
  const fromArr = strArrOpt(v, cap);
  if (fromArr.length) return fromArr;
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return [];
    const parts = t
      .split(/\n+|[•*]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    return (parts.length ? parts : [t]).slice(0, cap);
  }
  return [];
}

function strArrOrCsv(v: unknown, cap: number): string[] {
  const a = strArrOpt(v, cap);
  if (a.length) return a;
  if (typeof v === 'string' && v.trim()) {
    return v
      .split(/[,;]\s*|\n+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, cap);
  }
  return [];
}

function parsePipelineLabel(raw: unknown): ImagePipelineLabel | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim().toLowerCase();
  if (s === 'real' || s === 'authentic') return 'real';
  if (s === 'ai_generated' || s === 'fake' || s === 'synthetic') return 'ai_generated';
  if (s === 'uncertain' || s === 'unknown') return 'uncertain';
  return undefined;
}

/** Parses successful POST /api/predict-image JSON (legacy + structured pipeline fields). */
export function parsePredictImageApiSuccess(o: Record<string, unknown>): PredictImageApiSuccess {
  const pipelineLabel = parsePipelineLabel(o.label);
  const verdictRaw = typeof o.verdict === 'string' ? o.verdict.trim().toLowerCase() : '';
  const verdictNorm = verdictRaw.replace(/-/g, '_');
  let verdict: ImageScreeningVerdict | null =
    verdictNorm === 'likely_ai_generated' || (verdictNorm.includes('likely') && verdictNorm.includes('ai'))
      ? 'likely_ai_generated'
      : verdictNorm === 'suspicious'
        ? 'suspicious'
        : verdictNorm === 'authentic'
          ? 'authentic'
          : verdictNorm === 'inconclusive' || verdictNorm === 'uncertain'
            ? 'inconclusive'
            : null;

  if (!verdict && pipelineLabel) {
    verdict =
      pipelineLabel === 'ai_generated'
        ? 'likely_ai_generated'
        : pipelineLabel === 'real'
          ? 'authentic'
          : 'inconclusive';
  }
  if (!verdict) {
    throw new Error('Cloud API image response missing a valid verdict.');
  }

  let conf = Number(o.confidence);
  if (!Number.isFinite(conf)) throw new Error('Cloud API image response missing confidence.');
  if (conf > 1.0001) conf = Math.max(0, Math.min(1, conf / 100));
  conf = Math.max(0, Math.min(1, conf));

  const reasoning = reasoningFromApi(o.reasoning, 16);
  const summaryFromApi = typeof o.summary === 'string' ? o.summary.trim() : '';
  const summary =
    summaryFromApi ||
    (reasoning.length ? reasoning.slice(0, 4).join(' ') : '') ||
    (typeof o.explanation === 'string' && o.explanation.trim()
      ? String(o.explanation).trim().slice(0, 800)
      : '') ||
    'Visual screening completed; see reasoning and model limitations for caveats.';

  const riskFactors = Array.isArray(o.riskFactors)
    ? o.riskFactors.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const authenticitySignals = Array.isArray(o.authenticitySignals)
    ? o.authenticitySignals.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const limitations = Array.isArray(o.limitations)
    ? o.limitations.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : [];
  const model = typeof o.model === 'string' ? o.model.trim() : '';

  const displayLabel = typeof o.displayLabel === 'string' ? o.displayLabel.trim() : undefined;
  const recommendation = typeof o.recommendation === 'string' ? o.recommendation.trim() : undefined;

  const fakeP = Number(o.fakeProbability);
  const realP = Number(o.realProbability);

  return {
    success: true,
    type: 'image',
    pipelineLabel,
    fakeProbability: Number.isFinite(fakeP) ? Math.max(0, Math.min(1, fakeP)) : undefined,
    realProbability: Number.isFinite(realP) ? Math.max(0, Math.min(1, realP)) : undefined,
    reasoning: reasoning.length ? reasoning : undefined,
    detectedArtifacts: strArrOrCsv(o.detectedArtifacts, 16).length
      ? strArrOrCsv(o.detectedArtifacts, 16)
      : undefined,
    provider: typeof o.provider === 'string' ? o.provider.trim() : undefined,
    processingTimeMs:
      typeof o.processingTimeMs === 'number' && Number.isFinite(o.processingTimeMs)
        ? Math.round(o.processingTimeMs)
        : undefined,
    verdict,
    confidence: conf,
    summary,
    riskFactors,
    authenticitySignals,
    limitations,
    model,
    result: typeof o.result === 'string' ? o.result : undefined,
    explanation: typeof o.explanation === 'string' ? o.explanation : undefined,
    prediction:
      o.prediction && typeof o.prediction === 'object'
        ? (o.prediction as PredictImageApiSuccess['prediction'])
        : undefined,
    displayLabel,
    recommendation,
  };
}

export async function predictImage(
  localImageUri: string,
  options?: { timeoutMs?: number },
): Promise<PredictImageApiSuccess> {
  const base = getResolvedApiBaseUrl();
  if (!base) {
    throw new Error('EXPO_PUBLIC_API_BASE_URL is not set; cloud inference is disabled.');
  }
  const { base64, mimeType } = await readLocalImageAsBase64(localImageUri);
  const url = `${base}/api/predict-image`;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const res = await fetchWithTimeoutRetry(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: base64, mimeType }),
    },
    { timeoutMs, retries: 2, retryDelayMs: 900 },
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
  const o = data as Record<string, unknown>;
  if (o.success !== true || o.type !== 'image') {
    throw new Error('Cloud API returned an unexpected image response shape.');
  }
  return parsePredictImageApiSuccess(o);
}

export async function predictVideoFrames(
  frames: { frameIndex: number; timestampMs: number; localImageUri: string }[],
  options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
    videoId?: string;
    videoMetadata?: { durationMs?: number; aspectRatio?: string; fps?: string | number };
  },
): Promise<PredictVideoApiResponse> {
  const base = getResolvedApiBaseUrl();
  if (!base) {
    throw new Error('EXPO_PUBLIC_API_BASE_URL is not set; cloud inference is disabled.');
  }
  if (!frames.length) {
    throw new Error('PREDICT_VIDEO_NO_FRAMES');
  }
  const bodyFrames: { frameIndex: number; timestampMs: number; imageBase64: string; mimeType: string }[] = [];
  for (const f of frames) {
    const { base64, mimeType } = await readLocalImageAsBase64(f.localImageUri);
    bodyFrames.push({
      frameIndex: f.frameIndex,
      timestampMs: f.timestampMs,
      imageBase64: base64,
      mimeType,
    });
  }
  const timeoutMs = Math.min(
    options?.timeoutMs ?? VIDEO_BATCH_TIMEOUT_MS,
    55_000 + frames.length * 52_000,
  );
  const body: Record<string, unknown> = { frames: bodyFrames, metadata: {}, videoMetadata: {} };
  if (options?.videoId && typeof options.videoId === 'string' && options.videoId.trim()) {
    body.videoId = options.videoId.trim().slice(0, 80);
  }
  const meta: { durationMs?: number; aspectRatio?: string; fps?: string | number } = {};
  if (options?.videoMetadata && typeof options.videoMetadata === 'object') {
    const vm = options.videoMetadata;
    if (typeof vm.durationMs === 'number' && Number.isFinite(vm.durationMs) && vm.durationMs >= 0) {
      meta.durationMs = Math.round(vm.durationMs);
    }
    if (typeof vm.aspectRatio === 'string' && vm.aspectRatio.trim()) {
      meta.aspectRatio = vm.aspectRatio.trim().slice(0, 32);
    }
    if (vm.fps != null && String(vm.fps).trim()) {
      meta.fps = typeof vm.fps === 'number' ? vm.fps : String(vm.fps).trim().slice(0, 24);
    }
  }
  body.metadata = Object.keys(meta).length ? meta : {};
  body.videoMetadata = body.metadata;

  const url = `${base}/api/predict-video`;
  let res: Response;
  try {
    res = await fetchWithTimeoutRetry(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: options?.signal,
      },
      { timeoutMs, retries: 1, retryDelayMs: 900 },
    );
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    const m = e instanceof Error ? e.message : String(e);
    if (options?.signal?.aborted && (name === 'AbortError' || /abort/i.test(m))) {
      throw e instanceof Error ? e : new Error(String(e));
    }
    throw new Error('PREDICT_VIDEO_UNREACHABLE');
  }

  const rawText = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(rawText) as unknown;
  } catch {
    throw new Error('PREDICT_VIDEO_INVALID_JSON');
  }
  if (!res.ok) {
    const errMsg = readApiErrorMessage(data) ?? `HTTP ${res.status}`;
    const errCode = readApiErrorCode(data);
    if (res.status === 413) throw new Error('PREDICT_VIDEO_PAYLOAD_TOO_LARGE');
    if (res.status === 408 || res.status === 504) throw new Error('PREDICT_VIDEO_TIMEOUT');
    if (res.status === 429) throw new Error('PREDICT_VIDEO_RATE_LIMIT');
    if (res.status === 401 || errCode === 'OPENAI_AUTH') throw new Error('PREDICT_VIDEO_SERVER_AUTH');
    if (res.status === 500 && (errCode === 'CONFIG' || /configuration|not configured/i.test(errMsg))) {
      throw new Error('PREDICT_VIDEO_SERVER_CONFIG');
    }
    if (res.status === 502 || res.status === 503) throw new Error(`PREDICT_VIDEO_UPSTREAM|${errMsg}`);
    throw new Error(errMsg);
  }
  const parsed = parsePredictVideoApiResponse(data);
  if (!parsed) {
    throw new Error('PREDICT_VIDEO_INVALID_RESPONSE');
  }
  return parsed;
}

/** Live scroll mode: same vision response as predict-image; server applies stricter rate limits. */
export async function predictLiveFrameFromBase64(
  base64: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
  options?: { timeoutMs?: number },
): Promise<PredictImageApiSuccess> {
  const base = getResolvedApiBaseUrl();
  if (!base) {
    throw new Error('EXPO_PUBLIC_API_BASE_URL is not set; cloud inference is disabled.');
  }
  const url = `${base}/api/predict-live-frame`;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const res = await fetchWithTimeoutRetry(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: base64, mimeType, liveMode: true }),
    },
    { timeoutMs, retries: 1, retryDelayMs: 900 },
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
  const o = data as Record<string, unknown>;
  if (o.success !== true || o.type !== 'image') {
    throw new Error('Cloud API returned an unexpected image response shape.');
  }
  return parsePredictImageApiSuccess(o);
}
