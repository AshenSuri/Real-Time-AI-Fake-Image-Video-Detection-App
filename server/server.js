/**
 * Express API: image vision via OpenAI (preferred), OpenRouter, or optional Gemini; text explanations stay server-side.
 * Logs recent HTTP requests for debugging; exposes /api/predict-image, /api/predict-live-frame (same pipeline, live throttling), /api/predict-video-frame, /api/predict-video (batched sampled frames), /api/verify-video-authenticity, /api/predict, /api/activity.
 * In non-production, /api/predict-image and /api/predict-video-frame log wall time; WARN when >= ~55s (Expo video frame cloud cap).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { OpenRouter } from '@openrouter/sdk';
import { resolveOpenAiVisionModelName } from './lib/aiFakeImageVision.mjs';
import { runOpenAiVideoBatchScreening } from './lib/aiFakeVideoBatchVision.mjs';
import {
  runStructuredOpenAiImageVision,
  legacyBinaryToStructured,
  structuredLabelToLegacyVerdict,
  structuredLabelToImageLegacyResult,
  parseStructuredVideoFrameJson,
  structuredVideoFrameUserPrompt,
  aggregateStructuredVideoFrames,
  buildFallbackReasoning,
} from './lib/structuredVisionPipeline.mjs';
import { FORENSIC_SYSTEM, ensureInsightBundle, analyzeMediaWithVisionAI } from './lib/visionMediaAnalyze.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Primary env is server/.env (keys must never be committed).
 * `override: true` so values in this file win over pre-set process.env (often empty
 * `OPENAI_API_KEY` / `OPENROUTER_API_KEY` from the OS shell or IDE — without it, dotenv
 * would skip those keys and vision would ignore your server/.env keys).
 */
dotenv.config({ path: path.join(__dirname, '.env'), override: true });

/** Values that must never be sent as `Authorization: Bearer …` to OpenRouter. */
const VISION_PLACEHOLDER_KEYS = new Set([
  'your_key_here',
  'changeme',
  'replace_me',
  'xxx',
  'none',
  'null',
  'api_key',
  'openrouter_api_key',
  'sk-test',
]);

/** True if OpenRouter key looks configured (not empty / template). */
function isUsableOpenRouterApiKey(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length < 12) return false;
  if (VISION_PLACEHOLDER_KEYS.has(s.toLowerCase())) return false;
  return true;
}

/** True if Gemini key looks configured (not empty / template). */
function isUsableGeminiApiKey(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length < 30) return false;
  if (VISION_PLACEHOLDER_KEYS.has(s.toLowerCase())) return false;
  return true;
}

/** True if OpenAI / ChatGPT API key (sk-…) looks configured. */
function isUsableOpenAiApiKey(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length < 20) return false;
  if (!s.startsWith('sk-')) return false;
  if (VISION_PLACEHOLDER_KEYS.has(s.toLowerCase())) return false;
  return true;
}

/**
 * If vision keys are missing/blank here but set in the repo root `.env`
 * (common when only Expo’s root `.env` was edited), copy those values in.
 * Also replaces obvious placeholder values in server/.env (e.g. OPENROUTER_API_KEY=your_key_here)
 * when the root file contains a real key. (Gemini keys are not merged from root — use server/.env if you enable Gemini.)
 */
function supplementVisionKeysFromRootEnv() {
  const rootEnvPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(rootEnvPath)) return;
  let parsed;
  try {
    parsed = dotenv.parse(fs.readFileSync(rootEnvPath, 'utf8'));
  } catch {
    return;
  }
  const keys = ['OPENAI_API_KEY', 'OPENROUTER_API_KEY'];
  for (const k of keys) {
    const rootVal = typeof parsed[k] === 'string' ? parsed[k].trim() : '';
    if (!rootVal) continue;
    const cur = process.env[k];
    let curOk = false;
    if (k === 'OPENROUTER_API_KEY') curOk = isUsableOpenRouterApiKey(String(cur ?? ''));
    else if (k === 'OPENAI_API_KEY') curOk = isUsableOpenAiApiKey(String(cur ?? ''));
    if (!curOk) {
      process.env[k] = rootVal;
    }
  }
}

supplementVisionKeysFromRootEnv();

/** Avoid repeating the same CONFIG hint on every `/api/predict-image` request. */
let loggedPredictImageConfigMissing = false;

function visionProviderSummary() {
  if (isUsableOpenAiApiKey(process.env.OPENAI_API_KEY)) return 'openai';
  if (isUsableGeminiApiKey(process.env.GEMINI_API_KEY)) return 'gemini';
  if (isUsableOpenRouterApiKey(process.env.OPENROUTER_API_KEY)) return 'openrouter';
  return 'none';
}

/** Standard JSON error body for API routes (no HTML, no stack traces). */
function apiErrorJson(res, status, code, message) {
  res.status(status).json({
    success: false,
    error: { code, message },
  });
}

/** Serialize JSON safely; never throws to the route caller. */
function safeJson(res, payload) {
  try {
    res.json(payload);
  } catch (e) {
    console.error('[api] safeJson serialization failed:', e);
    if (!res.headersSent) {
      apiErrorJson(res, 500, 'SERIALIZATION', 'Could not format JSON response.');
    }
  }
}

/** Strip stack traces and bound length for client-safe messages. */
function normalizeApiError(err) {
  const code = err && typeof err === 'object' && err.code ? String(err.code) : '';
  const status = err && typeof err === 'object' && Number.isFinite(Number(err.status)) ? Number(err.status) : undefined;
  let message =
    err instanceof Error ? err.message : typeof err === 'string' ? err : String(err ?? 'Error');
  message = message.replace(/\n\s+at\s+.*/gm, '').trim().slice(0, 600);
  return { code, status, message };
}

const app = express();
/** Optional multipart image upload for POST /api/predict-image (field name: image). */
const predictImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024 },
});
app.use(cors());
/** Larger JSON ceiling for multi-frame /api/predict-video (base64 thumbnails). */
app.use((req, res, next) => {
  const pathOnly = typeof req.originalUrl === 'string' ? req.originalUrl.split('?')[0] : req.path;
  if (
    req.method === 'POST' &&
    (pathOnly === '/api/predict-video' || pathOnly === '/api/verify-video-authenticity')
  ) {
    return express.json({ limit: '48mb' })(req, res, next);
  }
  next();
});
app.use(express.json({ limit: '8mb' }));
app.use((err, _req, res, next) => {
  if (err instanceof SyntaxError && 'body' in err) {
    apiErrorJson(res, 400, 'VALIDATION_ERROR', 'Invalid JSON body.');
    return;
  }
  next(err);
});

const serverStartMs = Date.now();
const ACTIVITY_LIMIT = 40;
/** @type {Array<{ method: string; path: string; status: number; ms: number; at: string }>} */
let activityLog = [];

/** Rate limits for `liveMode` on POST /api/predict-image and POST /api/predict-live-frame (cost control). */
const LIVE_MODE_MIN_INTERVAL_MS = 4000;
const LIVE_MODE_DAILY_MAX_PER_CLIENT = 500;
/** @type {Map<string, { day: string; count: number; lastAt: number }>} */
const liveModeClientState = new Map();

function clientIpForRateLimit(req) {
  const xf = req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.trim()) {
    return xf.split(',')[0].trim();
  }
  const ra = req.socket?.remoteAddress;
  return typeof ra === 'string' && ra.trim() ? ra.trim() : 'unknown';
}

/**
 * @returns {{ ok: true } | { ok: false; code: string; message: string }}
 */
function checkLiveModeRateLimit(req) {
  const body = req.body;
  if (!body || body.liveMode !== true) {
    return { ok: true };
  }
  const ip = clientIpForRateLimit(req);
  const day = new Date().toISOString().slice(0, 10);
  const now = Date.now();
  let row = liveModeClientState.get(ip);
  if (!row || row.day !== day) {
    row = { day, count: 0, lastAt: 0 };
  }
  if (row.lastAt > 0 && now - row.lastAt < LIVE_MODE_MIN_INTERVAL_MS) {
    return {
      ok: false,
      code: 'LIVE_COOLDOWN',
      message: 'Live mode allows at most one cloud analysis every few seconds. Wait briefly and try again.',
    };
  }
  if (row.count >= LIVE_MODE_DAILY_MAX_PER_CLIENT) {
    return {
      ok: false,
      code: 'LIVE_DAILY_LIMIT',
      message: 'Daily live analysis limit reached for this client. Try again tomorrow.',
    };
  }
  row.lastAt = now;
  row.count += 1;
  liveModeClientState.set(ip, row);
  return { ok: true };
}

app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const pathOnly = typeof req.originalUrl === 'string' ? req.originalUrl.split('?')[0] : req.path;
    activityLog.unshift({
      method: req.method,
      path: pathOnly,
      status: res.statusCode,
      ms: Date.now() - start,
      at: new Date().toISOString(),
    });
    if (activityLog.length > ACTIVITY_LIMIT) {
      activityLog = activityLog.slice(0, ACTIVITY_LIMIT);
    }
  });
  next();
});

/** Liveness probe (browser / load balancers); does not call upstream LLMs. */
app.get('/health', (_req, res) => {
  res.status(200).json({
    ok: true,
    service: 'ai-fake-detection-backend',
    predictImageVision: visionProviderSummary(),
  });
});

/** App / Expo health: vision provider flags (never exposes API keys). */
app.get('/api/health', (_req, res) => {
  const openaiConfigured = isUsableOpenAiApiKey(process.env.OPENAI_API_KEY);
  const openrouterConfigured = isUsableOpenRouterApiKey(process.env.OPENROUTER_API_KEY);
  const geminiConfigured = isUsableGeminiApiKey(process.env.GEMINI_API_KEY);
  const model = resolveOpenAiVisionModelName();
  res.status(200).json({
    ok: true,
    openaiConfigured,
    openrouterConfigured,
    geminiConfigured,
    visionProvider: visionProviderSummary(),
    model,
  });
});

/** Recent GET/POST (etc.) handled by this process — for Settings UI / debugging. */
app.get('/api/activity', (_req, res) => {
  res.status(200).json({
    ok: true,
    uptimeMs: Date.now() - serverStartMs,
    requests: activityLog,
  });
});

const DEFAULT_MODEL =
  process.env.OPENROUTER_MODEL ?? 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';
const DEFAULT_VISION_MODEL =
  process.env.OPENROUTER_VISION_MODEL ??
  'qwen/qwen3-vl-8b-instruct,nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';
const AUTHENTIC_MIN_CONFIDENCE = Number(process.env.AUTHENTIC_MIN_CONFIDENCE) || 90;
const UNCERTAIN_REVIEW_CONFIDENCE = Number(process.env.UNCERTAIN_REVIEW_CONFIDENCE) || 60;
const OPENROUTER_TIMEOUT_MS = Number(process.env.OPENROUTER_TIMEOUT_MS) || 15000;
const OPENAI_TIMEOUT_MS = Number(process.env.OPENAI_TIMEOUT_MS) || 120000;
const OPENAI_VISION_MODEL_DEFAULT = 'gpt-4o';

/**
 * Expo video fact-check races each `POST /api/predict-image` at ~55s (`VIDEO_FRAME_CLOUD_ATTEMPT_MS` in AppStoreContext).
 * When the server exceeds this, the client often logs CLOUD_ATTEMPT_TIMEOUT and falls back to on-device classify.
 */
const PREDICT_IMAGE_SLOW_MS_HINT = 55_000;

/** Dev-only timing for vision routes; set LOG_PREDICT_IMAGE_TIMING=0 to silence successful fast logs. */
function logVisionRouteTiming(routeLabel, startedAtMs) {
  const elapsed = Date.now() - startedAtMs;
  if (elapsed >= PREDICT_IMAGE_SLOW_MS_HINT) {
    console.warn(
      `${routeLabel} SLOW upstream+handler total=${elapsed}ms (client cloud cap ~${PREDICT_IMAGE_SLOW_MS_HINT}ms — use LAN IP in EXPO_PUBLIC_API_BASE_URL, prefer a fast OPENAI_VISION_MODEL / OPENROUTER_VISION_MODEL, check quota and 502s, or raise VIDEO_FRAME_CLOUD_ATTEMPT_MS in the app).`,
    );
  } else if (process.env.NODE_ENV !== 'production' && process.env.LOG_PREDICT_IMAGE_TIMING !== '0') {
    console.log(`${routeLabel} ${elapsed}ms`);
  }
}

const GEMINI_VISION_MODEL_DEFAULT = 'gemini-2.0-flash';
const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 120000;
const GEMINI_VISION_MAX_OUTPUT_TOKENS = Math.min(
  8192,
  Math.max(256, Number(process.env.GEMINI_VISION_MAX_OUTPUT_TOKENS) || 2048),
);
/** Retries on 429 / RESOURCE_EXHAUSTED; uses RetryInfo delay when Google sends it. */
const GEMINI_QUOTA_MAX_RETRIES = Math.max(1, Math.min(12, Number(process.env.GEMINI_QUOTA_MAX_RETRIES) || 6));

const SYSTEM_EXPLAIN_JSON =
  'You respond with only a single JSON object: {"explanation":"..."}. No markdown, no code fences.';

/** When true (or OPENROUTER_REASONING=1), uses two OpenRouter rounds: reasoning, then strict JSON explanation. */
function openRouterReasoningEnabled() {
  const v = process.env.OPENROUTER_REASONING;
  return v === '1' || String(v ?? '').toLowerCase() === 'true';
}

/** Prefer @openrouter/sdk streaming (matches OpenRouter TS docs). Set OPENROUTER_USE_SDK=false for raw fetch only. */
function openRouterUseSdk() {
  const v = process.env.OPENROUTER_USE_SDK;
  return v === '1' || String(v ?? '').toLowerCase() === 'true';
}

async function withOpenRouterTimeout(promise, label) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(Object.assign(new Error(`${label} timed out after ${OPENROUTER_TIMEOUT_MS}ms`), {
        code: 'UPSTREAM_TIMEOUT',
      }));
    }, OPENROUTER_TIMEOUT_MS);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Streams chat completions; accumulates `delta.content`; reads reasoning token usage when present on final chunks.
 *
 * @param {string} apiKey
 * @param {string} model
 * @param {Array<{ role: string; content: string }>} messagesBase
 */
async function fetchExplanationViaSdkStream(apiKey, model, messagesBase) {
  const openrouter = new OpenRouter({
    apiKey,
    httpReferer: 'https://expo.dev',
    appTitle: 'AI Fake Detection - explain',
  });

  let stream;
  try {
    stream = await openrouter.chat.send({
      chatRequest: {
        model,
        messages: messagesBase,
        stream: true,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw Object.assign(new Error(msg), { code: 'UPSTREAM_HTTP' });
  }

  let responseText = '';
  let reasoningTokens = null;

  try {
    for await (const chunk of stream) {
      if (chunk.error) {
        throw Object.assign(new Error(chunk.error.message), { code: 'UPSTREAM_HTTP' });
      }
      const delta = chunk.choices?.[0]?.delta;
      const piece = delta?.content;
      if (piece) responseText += piece;

      const rt = chunk.usage?.completionTokensDetails?.reasoningTokens;
      if (rt != null) reasoningTokens = rt;
    }
  } catch (err) {
    if (err?.code === 'UPSTREAM_HTTP') throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw Object.assign(new Error(msg), { code: 'UPSTREAM_HTTP' });
  }

  if (reasoningTokens != null) {
    console.log('[openrouter/sdk] reasoning tokens:', reasoningTokens);
  }

  let explanation = tryParseExplanationJson(responseText);
  if (!explanation) {
    console.warn('[openrouter/sdk] stream reply not valid JSON explanation; retrying non-stream:', String(responseText).slice(0, 140));
    const data = await openRouterCompletion(apiKey, { model, messages: messagesBase });
    const content = data?.choices?.[0]?.message?.content;
    explanation = tryParseExplanationJson(content);
    if (!explanation) {
      console.warn('[openrouter/sdk] non-stream reply not valid JSON explanation; using deterministic fallback:', String(content ?? responseText).slice(0, 140));
      return { explanation: fallbackExplanationFromMessages(messagesBase) };
    }
  }

  return { explanation };
}

function fallbackExplanationFromMessages(messages) {
  const userContent = String(messages.find((m) => m?.role === 'user')?.content ?? '');
  const result = userContent.includes('ai_generated') ? 'ai_generated' : 'authentic';
  const confidenceMatch = userContent.match(/Confidence:\s*(\d+(?:\.\d+)?)%/i);
  const confidence = confidenceMatch ? Number(confidenceMatch[1]) : 0;
  return fallbackExplanation(result, Number.isFinite(confidence) ? confidence : 0);
}

/**
 * One chat/completions round-trip (throws with err.code UPSTREAM_* on failure).
 * @param {string} apiKey
 * @param {Record<string, unknown>} body
 */
async function openRouterCompletion(apiKey, body) {
  const bearer = String(apiKey ?? '').trim();
  if (!bearer) {
    throw Object.assign(
      new Error('OpenRouter API key is empty; cannot send Authorization header (fix OPENROUTER_API_KEY in server/.env).'),
      { code: 'CONFIG' },
    );
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OPENROUTER_TIMEOUT_MS);
  let orRes;
  try {
    orRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://expo.dev',
        'X-Title': 'AI Fake Detection - explain',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw Object.assign(new Error(`OpenRouter timed out after ${OPENROUTER_TIMEOUT_MS}ms`), {
        code: 'UPSTREAM_TIMEOUT',
      });
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  const raw = await orRes.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON from model provider'), {
      code: 'UPSTREAM_PARSE',
      detail: raw.slice(0, 200),
    });
  }

  if (!orRes.ok) {
    const msg = data?.error?.message ?? raw.slice(0, 200);
    throw Object.assign(new Error(msg), { code: 'UPSTREAM_HTTP', status: orRes.status });
  }

  return data;
}

/**
 * OpenAI Chat Completions (ChatGPT API) — same message shape as OpenRouter for vision JSON.
 * @param {string} apiKey
 * @param {Record<string, unknown>} body
 */
async function openAiChatCompletion(apiKey, body) {
  const bearer = String(apiKey ?? '').trim();
  if (!bearer) {
    throw Object.assign(
      new Error('OpenAI API key is empty; set OPENAI_API_KEY in server/.env (ChatGPT / platform.openai.com API key).'),
      { code: 'CONFIG' },
    );
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS);
  let oaRes;
  try {
    oaRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw Object.assign(new Error(`OpenAI timed out after ${OPENAI_TIMEOUT_MS}ms`), {
        code: 'UPSTREAM_TIMEOUT',
      });
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  const raw = await oaRes.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON from OpenAI'), {
      code: 'UPSTREAM_PARSE',
      detail: raw.slice(0, 200),
    });
  }

  if (!oaRes.ok) {
    const msg = data?.error?.message ?? raw.slice(0, 200);
    throw Object.assign(new Error(msg), { code: 'UPSTREAM_HTTP', status: oaRes.status });
  }

  return data;
}

function buildUserPrompt(result, confidence) {
  return `You are an AI forensic assistant.

Input:
- Detection result: ${result}
- Confidence: ${confidence}%

Task:
Explain in simple terms why this content may be AI-generated or authentic.
Keep it short and user-friendly.

Return ONLY valid JSON in this exact shape (no markdown):
{"explanation":"your text here"}`;
}

function fallbackExplanation(result, confidence) {
  if (result === 'authentic') {
    return `The detector marked this as likely authentic with ${Math.round(confidence)}% confidence. Treat this as an automated signal, not forensic proof.`;
  }
  return `The detector marked this as likely AI-generated or manipulated with ${Math.round(confidence)}% confidence. Treat this as an automated signal and review the content manually.`;
}

function stripCodeFences(text) {
  let t = String(text).trim();
  if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '');
  }
  return t.trim();
}

function tryParseExplanationJson(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = stripCodeFences(text);
  const fromBrace = trimmed.indexOf('{');
  const sliced = fromBrace >= 0 ? trimmed.slice(fromBrace) : trimmed;
  try {
    const obj = JSON.parse(sliced.trim());
    if (obj && typeof obj.explanation === 'string') {
      return obj.explanation.trim();
    }
  } catch {
    /* try loose match */
  }
  const brace = sliced.match(/\{[\s\S]*"explanation"[\s\S]*\}/);
  if (brace) {
    try {
      const obj = JSON.parse(brace[0]);
      if (typeof obj.explanation === 'string') return obj.explanation.trim();
    } catch {
      /* ignore */
    }
  }
  return null;
}

/**
 * Builds the app-facing explanation string from structured vision JSON (and legacy `explanation`).
 * @param {Record<string, unknown>} obj
 * @returns {string}
 */
function composeVisionExplanationFromJson(obj) {
  const parts = [];
  const ex = typeof obj.explanation === 'string' ? obj.explanation.trim() : '';
  if (ex) parts.push(ex);
  const aiPct = Number(obj.ai_probability_percent);
  if (Number.isFinite(aiPct)) {
    const rounded = Math.round(Math.max(0, Math.min(100, aiPct)));
    parts.push(`Probability score (AI-generated): ${rounded}%`);
  }
  const kr = typeof obj.key_reasons === 'string' ? obj.key_reasons.trim() : '';
  if (kr) parts.push(`Key reasons:\n${kr}`);
  const sa = typeof obj.suspicious_areas === 'string' ? obj.suspicious_areas.trim() : '';
  if (sa) parts.push(`Suspicious areas:\n${sa}`);
  const ca = typeof obj.creation_assessment === 'string' ? obj.creation_assessment.trim() : '';
  if (ca) {
    parts.push(`Edited, enhanced, or fully AI-created:\n${ca}`);
  }
  const da = typeof obj.detailed_analysis === 'string' ? obj.detailed_analysis.trim() : '';
  if (da) parts.push(da);
  return parts.join('\n\n').trim();
}

/**
 * @param {Record<string, unknown>} obj
 * @returns {{ result: string; confidence: number; explanation: string } | null}
 */
function normalizePredictionFromVisionJson(obj) {
  let result = obj?.result;
  const aiProb = Number(obj.ai_probability_percent);

  if (result !== 'authentic' && result !== 'ai_generated') {
    if (Number.isFinite(aiProb)) {
      result = aiProb >= 50 ? 'ai_generated' : 'authentic';
    } else {
      return null;
    }
  }

  let confidence = Number(obj.confidence);
  if (!Number.isFinite(confidence)) {
    if (Number.isFinite(aiProb)) {
      confidence = result === 'ai_generated' ? aiProb : 100 - aiProb;
    } else {
      return null;
    }
  }

  const explanation = composeVisionExplanationFromJson(obj);
  if (!explanation) return null;

  return {
    result,
    confidence: Math.max(0, Math.min(100, Math.round(confidence))),
    explanation,
  };
}

function tryParsePredictionJson(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = stripCodeFences(text);
  const fromBrace = trimmed.indexOf('{');
  const sliced = fromBrace >= 0 ? trimmed.slice(fromBrace) : trimmed;
  try {
    let obj = JSON.parse(sliced.trim());
    if (typeof obj === 'string') {
      obj = JSON.parse(stripCodeFences(obj).trim());
    }
    const norm = normalizePredictionFromVisionJson(obj);
    if (norm) return norm;
  } catch {
    /* try loose match */
  }

  const brace = sliced.match(/\{[\s\S]*"result"[\s\S]*\}/);
  if (brace) {
    try {
      let obj = JSON.parse(brace[0]);
      if (typeof obj === 'string') {
        obj = JSON.parse(stripCodeFences(obj).trim());
      }
      const norm = normalizePredictionFromVisionJson(obj);
      if (norm) return norm;
    } catch {
      /* ignore */
    }
  }

  return null;
}

function clampIntPercent(n, fallback = 55) {
  const x = Number(n);
  if (!Number.isFinite(x)) return fallback;
  return Math.max(0, Math.min(100, Math.round(x)));
}

/** @type {Record<string, true>} */
const VIDEO_FRAME_CLASS_MAP = {
  REAL_CAMERA_CAPTURE: true,
  AI_GENERATED_VIDEO: true,
  AI_ANIMATED_SYNTHETIC: true,
  DEEPFAKE_FACE_SWAP: true,
  AI_AVATAR_OR_CLONE: true,
  HEAVILY_EDITED_OR_FILTERED: true,
  SOCIAL_MEDIA_REUPLOAD: true,
  INCONCLUSIVE: true,
};

/** @returns {string} canonical frame_class key */
function normalizeVideoFrameClass(raw) {
  const key = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (VIDEO_FRAME_CLASS_MAP[key]) return key;
  /** tolerate minor variants */
  const compact = key.replace(/[^A-Z_]/g, '');
  if (VIDEO_FRAME_CLASS_MAP[compact]) return compact;
  return 'INCONCLUSIVE';
}

/** @returns {typeof VideoFrameSubjects extends infer U ? string : never} simple union string */
function normalizeDetectedSubject(raw) {
  const t = String(raw ?? 'unknown').trim().toLowerCase().replace(/\s+/g, '_');
  const allowed = new Set([
    'human',
    'animal',
    'anthropomorphic_animal',
    'avatar',
    'cartoon_or_animation',
    'public_figure_clone',
    'object_scene',
    'unknown',
  ]);
  return allowed.has(t) ? t : 'unknown';
}

function formatPrimaryIndicatorsForExplanation(list) {
  if (!Array.isArray(list) || !list.length) return '';
  try {
    const lines = list
      .slice(0, 8)
      .map((p) => {
        if (!p || typeof p !== 'object') return null;
        const n = typeof p.name === 'string' ? p.name : '';
        const sev = typeof p.severity === 'string' ? p.severity : '';
        const ex = typeof p.explanation === 'string' ? p.explanation : '';
        if (!n && !ex) return null;
        return `- ${sev ? `[${sev}] ` : ''}${n}: ${ex}`.trim();
      })
      .filter(Boolean);
    return lines.length ? `Primary indicators:\n${lines.join('\n')}` : '';
  } catch {
    return '';
  }
}

/**
 * @param {Record<string, unknown>} obj raw model JSON
 * @returns {{
 *   result: 'authentic'|'ai_generated'|'uncertain';
 *   confidence: number;
 *   explanation: string;
 *   ai_probability_percent: number;
 *   frame_class: string;
 *   detected_subject_type: string;
 *   internal_class: string;
 *   is_synthetic_scene: boolean;
 *   is_deepfake_or_clone: boolean;
 *   is_social_media_compressed: boolean;
 * } | null}
 */
function normalizeVideoFrameForensicsJson(obj) {
  if (!obj || typeof obj !== 'object') return null;

  const frame_class = normalizeVideoFrameClass(obj.frame_class);
  const ai_probability_percent = clampIntPercent(obj.ai_probability_percent, 50);
  let modelConf = clampIntPercent(obj.confidence, 65);
  const forensic_summary = typeof obj.forensic_summary === 'string' ? obj.forensic_summary.trim() : '';
  const prim = formatPrimaryIndicatorsForExplanation(obj.primary_indicators);
  const ignored = Array.isArray(obj.non_ai_artifacts_ignored)
    ? obj.non_ai_artifacts_ignored.filter((x) => typeof x === 'string').slice(0, 12)
    : [];
  const ignoredLine = ignored.length ? `Not used as AI-only evidence: ${ignored.join('; ')}.` : '';

  let result = 'uncertain';
  const ui = String(obj.ui_result ?? '').trim().toLowerCase();
  if (ui.includes('ai') && ui.includes('detect')) result = 'ai_generated';
  else if (ui.includes('suspicious')) result = 'uncertain';
  else if (ui.includes('inconclusive')) result = 'uncertain';
  else if (ui.includes('authentic') || ui === 'real') result = 'authentic';
  else {
    if (frame_class === 'REAL_CAMERA_CAPTURE') result = 'authentic';
    else if (frame_class === 'SOCIAL_MEDIA_REUPLOAD') {
      result = ai_probability_percent <= 35 ? 'authentic' : 'uncertain';
    } else if (
      frame_class === 'AI_GENERATED_VIDEO' ||
      frame_class === 'AI_ANIMATED_SYNTHETIC' ||
      frame_class === 'DEEPFAKE_FACE_SWAP' ||
      frame_class === 'AI_AVATAR_OR_CLONE'
    ) {
      result = 'ai_generated';
    } else if (frame_class === 'HEAVILY_EDITED_OR_FILTERED') {
      result = 'uncertain';
    } else if (frame_class === 'INCONCLUSIVE') {
      result = 'uncertain';
    } else {
      result = ai_probability_percent >= 55 ? 'ai_generated' : ai_probability_percent >= 40 ? 'uncertain' : 'authentic';
    }
  }

  /** Unified confidence in the chosen result (0–100) */
  let confidence =
    result === 'ai_generated'
      ? Math.max(modelConf, ai_probability_percent)
      : result === 'authentic'
        ? Math.max(modelConf, 100 - ai_probability_percent)
        : Math.max(35, Math.round(50 + Math.abs(ai_probability_percent - 50)));

  const explanation = [forensic_summary, prim, ignoredLine, `Frame class: ${frame_class}.`].filter(Boolean).join('\n\n');

  if (!String(explanation).trim()) return null;

  return {
    result,
    confidence,
    explanation,
    ai_probability_percent,
    frame_class,
    detected_subject_type: normalizeDetectedSubject(obj.detected_subject_type),
    internal_class: frame_class,
    is_synthetic_scene: obj.is_synthetic_scene === true,
    is_deepfake_or_clone: obj.is_deepfake_or_clone === true,
    is_social_media_compressed: obj.is_social_media_compressed === true,
  };
}

/**
 * Server-side safety net: avoids false REAL on obvious synthetic TikTok/AI content when the model hedges.
 *
 * @param {NonNullable<ReturnType<typeof normalizeVideoFrameForensicsJson>} n
 */
function applyVideoFrameServerGuard(n) {
  const ai = n.ai_probability_percent;
  const subj = n.detected_subject_type;
  const fc = n.frame_class;

  let out = { ...n };

  if (out.result === 'authentic' && out.is_synthetic_scene === true) {
    out = {
      ...out,
      result: 'ai_generated',
      confidence: Math.max(out.confidence, ai, 82),
    };
  }
  if (
    out.result === 'authentic' &&
    (subj === 'anthropomorphic_animal' || subj === 'public_figure_clone' || subj === 'avatar') &&
    (ai >= 38 || out.confidence < 92)
  ) {
    out = {
      ...out,
      result: 'ai_generated',
      confidence: Math.max(out.confidence, Math.max(ai, 78)),
    };
  }
  if (
    out.result === 'authentic' &&
    (fc === 'AI_GENERATED_VIDEO' ||
      fc === 'AI_ANIMATED_SYNTHETIC' ||
      fc === 'AI_AVATAR_OR_CLONE' ||
      fc === 'DEEPFAKE_FACE_SWAP')
  ) {
    out = {
      ...out,
      result: 'ai_generated',
      confidence: Math.max(out.confidence, Math.max(ai, 80)),
    };
  }
  if (out.result === 'authentic' && out.is_deepfake_or_clone === true) {
    out = {
      ...out,
      result: 'ai_generated',
      confidence: Math.max(out.confidence, ai, 75),
    };
  }
  if (out.result === 'authentic' && ai >= 40) {
    out = {
      ...out,
      result: ai >= 52 ? 'ai_generated' : 'uncertain',
      confidence: ai >= 52 ? Math.max(out.confidence, ai) : Math.min(out.confidence, 58),
    };
  }
  if (out.result === 'authentic' && ai > 35) {
    out = {
      ...out,
      result: 'uncertain',
      confidence: Math.min(out.confidence, 52),
    };
  }
  if ((fc === 'INCONCLUSIVE' || fc === 'HEAVILY_EDITED_OR_FILTERED') && out.result === 'authentic' && ai >= 35) {
    out = { ...out, result: 'uncertain', confidence: Math.min(out.confidence, 50) };
  }

  out.confidence = Math.max(0, Math.min(100, Math.round(out.confidence)));
  return out;
}

function tryExtractJsonObjectMaybe(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = stripCodeFences(text);
  const fromBrace = trimmed.indexOf('{');
  const sliced = fromBrace >= 0 ? trimmed.slice(fromBrace) : trimmed;
  try {
    let obj = JSON.parse(sliced.trim());
    if (typeof obj === 'string') obj = JSON.parse(stripCodeFences(obj).trim());
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    const brace = sliced.match(/\{[\s\S]*"frame_class"[\s\S]*\}/);
    if (!brace) return null;
    try {
      return JSON.parse(brace[0]);
    } catch {
      return null;
    }
  }
}

function tryParseVideoFramePredictionJson(text) {
  const obj = tryExtractJsonObjectMaybe(text);
  if (!obj || typeof obj !== 'object') return null;
  /** Need at least one forensic signal */
  const hasFrameClass = obj.frame_class !== undefined && obj.frame_class !== null && `${obj.frame_class}`.trim() !== '';
  const hasUi = obj.ui_result !== undefined && obj.ui_result !== null && `${obj.ui_result}`.trim() !== '';
  const hasAi = obj.ai_probability_percent !== undefined && obj.ai_probability_percent !== null;
  if (!hasFrameClass && !hasUi && !hasAi) return null;
  const norm = normalizeVideoFrameForensicsJson(obj);
  if (!norm) return null;
  return applyVideoFrameServerGuard(norm);
}

function tryParseLoosePredictionText(text) {
  if (!text || typeof text !== 'string') return null;
  const cleaned = stripCodeFences(text).trim();
  const lower = cleaned.toLowerCase();

  let result = null;
  if (
    lower.includes('ai_generated') ||
    lower.includes('ai-generated') ||
    lower.includes('ai generated') ||
    lower.includes('synthetic') ||
    lower.includes('generated') ||
    lower.includes('deepfake') ||
    lower.includes('manipulated')
  ) {
    result = 'ai_generated';
  } else if (
    lower.includes('authentic') ||
    lower.includes('real') ||
    lower.includes('genuine') ||
    lower.includes('human-captured') ||
    lower.includes('photograph')
  ) {
    result = 'authentic';
  }

  if (!result) return null;

  const percentMatch = cleaned.match(/(\d{1,3})(?:\.\d+)?\s*%/);
  const confidence = percentMatch
    ? Math.max(0, Math.min(100, Number(percentMatch[1])))
    : 65;

  return {
    result,
    confidence,
    explanation: cleaned.slice(0, 260) || 'Vision model returned a non-JSON classification.',
  };
}

function applyStrictAuthenticThreshold(prediction) {
  if (
    prediction?.result === 'authentic' &&
    Number(prediction.confidence) < AUTHENTIC_MIN_CONFIDENCE
  ) {
    return {
      result: 'ai_generated',
      confidence: UNCERTAIN_REVIEW_CONFIDENCE,
      explanation:
        `Strict AI-screening rule: authentic confidence ${Math.round(Number(prediction.confidence))}% is below ` +
        `${AUTHENTIC_MIN_CONFIDENCE}%, so this is flagged as AI-generated/manual review. ${prediction.explanation}`,
    };
  }
  return prediction;
}

/**
 * @param {'authentic'|'ai_generated'} result
 * @param {number} safeConfidence 0–100
 * @returns {Promise<{ explanation: string }>}
 */
async function fetchExplanationFromOpenRouter(result, safeConfidence) {
  const apiKey = typeof process.env.OPENROUTER_API_KEY === 'string' ? process.env.OPENROUTER_API_KEY.trim() : '';
  if (!isUsableOpenRouterApiKey(apiKey)) {
    throw Object.assign(
      new Error(
        'OPENROUTER_API_KEY is missing or still a placeholder. Set a real key from https://openrouter.ai/keys in server/.env (or root .env).',
      ),
      { code: 'CONFIG' },
    );
  }

  const model = (process.env.OPENROUTER_MODEL ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const userContent = buildUserPrompt(result, safeConfidence);

  const messagesBase = [
    { role: 'system', content: SYSTEM_EXPLAIN_JSON },
    { role: 'user', content: userContent },
  ];

  if (!openRouterReasoningEnabled()) {
    if (openRouterUseSdk()) {
      return withOpenRouterTimeout(
        fetchExplanationViaSdkStream(apiKey, model, messagesBase),
        'OpenRouter SDK stream',
      );
    }

    const data = await openRouterCompletion(apiKey, { model, messages: messagesBase });
    const content = data?.choices?.[0]?.message?.content;
    const explanation = tryParseExplanationJson(content);
    if (!explanation) {
      console.warn('[api/explain] model reply not valid JSON; using deterministic fallback:', String(content).slice(0, 140));
      return { explanation: fallbackExplanation(result, safeConfidence) };
    }
    return { explanation };
  }

  // OpenRouter reasoning flow: round 1 with reasoning.enabled, preserve reasoning_details on assistant.
  const data1 = await openRouterCompletion(apiKey, {
    model,
    messages: messagesBase,
    reasoning: { enabled: true },
  });

  const msg1 = data1?.choices?.[0]?.message;
  if (!msg1) {
    throw Object.assign(new Error('No assistant message in reasoning response'), {
      code: 'PARSE_MODEL',
    });
  }

  /** @type {Record<string, unknown>} */
  const assistantWithReasoning = {
    role: 'assistant',
    content: typeof msg1.content === 'string' ? msg1.content : '',
  };
  if (msg1.reasoning_details != null) {
    assistantWithReasoning.reasoning_details = msg1.reasoning_details;
  }

  const followUp =
    'You are done reasoning. Output the final user-facing explanation as ONLY valid JSON — exact shape {"explanation":"..."} — short, plain language. No markdown, no code fences, no extra keys or text outside the JSON object.';

  const data2 = await openRouterCompletion(apiKey, {
    model,
    messages: [...messagesBase, assistantWithReasoning, { role: 'user', content: followUp }],
  });

  const content2 = data2?.choices?.[0]?.message?.content;
  const explanation = tryParseExplanationJson(content2);
  if (!explanation) {
    console.warn('[api/explain] reasoning reply not valid JSON; using deterministic fallback:', String(content2).slice(0, 140));
    return { explanation: fallbackExplanation(result, safeConfidence) };
  }

  return { explanation };
}

/**
 * @param {'authentic'|'ai_generated'} result
 * @param {number} safeConfidence 0–100
 * @returns {Promise<{ explanation: string }>}
 */
async function fetchExplanationFromOpenAi(result, safeConfidence) {
  const apiKey = typeof process.env.OPENAI_API_KEY === 'string' ? process.env.OPENAI_API_KEY.trim() : '';
  if (!isUsableOpenAiApiKey(apiKey)) {
    throw Object.assign(new Error('OPENAI_API_KEY is missing or invalid.'), { code: 'CONFIG' });
  }
  const model = (process.env.OPENAI_MODEL ?? 'gpt-4o-mini').trim() || 'gpt-4o-mini';
  const userContent = buildUserPrompt(result, safeConfidence);
  const messagesBase = [
    { role: 'system', content: SYSTEM_EXPLAIN_JSON },
    { role: 'user', content: userContent },
  ];
  const data = await openAiChatCompletion(apiKey, {
    model,
    temperature: 0,
    max_tokens: 600,
    response_format: { type: 'json_object' },
    messages: messagesBase,
  });
  const content = data?.choices?.[0]?.message?.content;
  const explanation = tryParseExplanationJson(content);
  if (!explanation) {
    console.warn('[api/explain] OpenAI reply not valid JSON; using deterministic fallback:', String(content).slice(0, 140));
    return { explanation: fallbackExplanation(result, safeConfidence) };
  }
  return { explanation };
}

async function fetchExplanationPrimary(result, safeConfidence) {
  if (isUsableOpenAiApiKey(process.env.OPENAI_API_KEY)) {
    return fetchExplanationFromOpenAi(result, safeConfidence);
  }
  return fetchExplanationFromOpenRouter(result, safeConfidence);
}

function validateImagePredictionBody(body) {
  const imageUrl = typeof body?.imageUrl === 'string' ? body.imageUrl.trim() : '';
  const imageBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim() : 'image/jpeg';

  if (!imageUrl && !imageBase64) {
    return { error: 'Missing imageUrl or imageBase64.', status: 400 };
  }

  if (imageUrl && !/^https?:\/\//i.test(imageUrl) && !imageUrl.startsWith('data:image/')) {
    return { error: 'imageUrl must be http(s) or data:image URI.', status: 400 };
  }

  if (imageBase64 && !/^image\/(jpeg|jpg|png|webp)$/i.test(mimeType)) {
    return { error: 'mimeType must be image/jpeg, image/png, or image/webp.', status: 400 };
  }

  return { imageUrl, imageBase64, mimeType };
}

function buildVisionPrompt() {
  return `Analyze this uploaded image and determine whether it is likely AI-generated or a real photograph. Examine details such as lighting consistency, shadows, skin texture, reflections, background artifacts, text distortions, object symmetry, unnatural details, and metadata clues if available. If EXIF/metadata is not supplied with the request, state that limitation in detailed_analysis.

Give:

- A probability score (0–100%) of being AI-generated
- Key reasons for your conclusion
- Any suspicious areas in the image
- Whether the image appears edited, enhanced, or fully AI-created

Be detailed and objective in your analysis.

You MUST respond with ONLY a single JSON object (no markdown, no code fences, no text before or after). Use exactly these keys:
{
  "result": "authentic" | "ai_generated",
  "confidence": <integer 0-100, confidence in the chosen "result">,
  "ai_probability_percent": <integer 0-100, probability the image is AI-generated>,
  "key_reasons": "<string>",
  "suspicious_areas": "<string: describe regions or issues; say if none>",
  "creation_assessment": "<string: edited vs enhanced vs fully AI vs likely real photo>",
  "detailed_analysis": "<string: objective walkthrough of lighting, shadows, texture, artifacts, symmetry, text, etc.>"
}

Rules:
- "result" and "ai_probability_percent" must be consistent (usually ai_probability_percent >= 50 implies "ai_generated" unless strong evidence in detailed_analysis justifies otherwise).
- Fill every string key with substantive content; do not omit keys.`;
}

/** Single-frame vision classifier for `/api/predict-video-frame` (compact JSON). */
function buildSimpleVideoFramePrompt() {
  return (
    `You are a strict forensic analyst for SINGLE FRAMES extracted from social video (may be TikTok/Reels).\n\n` +
    `Your PRIMARY job is to catch AI-generated video, diffusion output, deepfakes, face clones, stylized AI avatars, ` +
    `impossible anatomy, anthropomorphic animals in human roles, and synthetic backgrounds — not only face-swaps.\n\n` +
    `Systematically check (briefly in your reasoning):\n` +
    `- Skin / fur / fabric: overly smooth, waxy, plastic, or “airbrushed” diffusion texture\n` +
    `- Hands, fingers, paws, teeth, eyes, ears: wrong count, melting, fused, or inconsistent between regions\n` +
    `- Hair / fur strands: clumpy smears, unrealistic highlights\n` +
    `- Text, logos, watermarks: warped, gibberish, or partly illegible (hallucination)\n` +
    `- Lighting & shadows: inconsistent direction, soft contact shadows missing, floating subjects\n` +
    `- Physics & props: objects intersect impossibly, motion-smear that looks warped\n` +
    `- Scene plausibility: cartoonish 3D, statue/philosopher CGI, obvious “AI video” look\n\n` +
    `Rules:\n` +
    `- Compression, motion blur, low resolution, and TikTok UI alone are NOT enough for isAI=true — but they do not force isAI=false.\n` +
    `- If you see ANY strong synthetic or generated cue, set isAI=true.\n` +
    `- If the frame is genuinely ambiguous (only blur/compression, no clear pixels), set isAI=true with MODERATE confidence (55–75) ` +
    `and explain the uncertainty — do NOT default to “real” when unsure.\n` +
    `- Only set isAI=false when you have clear evidence of an unmodified real-camera capture; then use HIGH confidence (≥85).\n\n` +
    `Return valid JSON ONLY (no markdown, no code fences):\n` +
    `{ "isAI": boolean, "confidence": number, "reasoning": string }\n` +
    `"confidence" is 0–100 for your isAI decision. "reasoning" must cite what you see (or say “ambiguous—defaulting cautious”).`
  );
}

function reasoningSuggestsSynthetic(reasoning, explanation) {
  const t = `${reasoning ?? ''}\n${explanation ?? ''}`.toLowerCase();
  if (/not\s+synthetic|not\s+ai-generated|unlikely\s+to\s+be\s+ai|clearly\s+real|real\s+camera|natural\s+photo|no\s+synthetic|credible\s+camera/i.test(t)) {
    return false;
  }
  return /synthetic|ai[- ]generated|deepfake|gan|diffusion model|diffusion-style|generated image|cgi|warped|artifact|uncanny|inconsistent anatomy|cloned face|face swap|animated character|computer[- ]generated|manipulated|fabricated|six fingers|melting fingers|plastic skin|waxy/.test(
    t,
  );
}

/**
 * Screening bias: avoid weak "authentic" defaults; escalate ambiguous & contradiction cases.
 *
 * @param {Record<string, unknown>} p normalized prediction-shaped object
 */
function applyAntiFalseRealVideoFrameGuard(p) {
  if (!p || typeof p !== 'object') return p;
  const explanation = typeof p.explanation === 'string' ? p.explanation : '';
  const reasoning = explanation;
  const conf = clampIntPercent(p.confidence, 70);
  const isAiResult = p.result === 'ai_generated';

  if (!isAiResult) {
    if (reasoningSuggestsSynthetic(reasoning, explanation)) {
      return {
        ...p,
        result: 'ai_generated',
        confidence: Math.max(conf, 68),
        explanation:
          explanation + ' [Guard: wording indicated synthetic cues — flagged as AI.]',
        ai_probability_percent: Math.max(
          typeof p.ai_probability_percent === 'number' ? clampIntPercent(p.ai_probability_percent, 65) : 65,
          65,
          100 - Math.min(conf, 95),
        ),
        frame_class: 'AI_GENERATED_VIDEO',
        internal_class: 'AI_GENERATED_VIDEO',
        is_synthetic_scene: true,
      };
    }

    /** “Authentic” with less than high certainty → do not treat as reliably real for this product. */
    const AUTHENTIC_MIN_CONF = 84;
    if (conf < AUTHENTIC_MIN_CONF) {
      const aiProb = Math.max(58, Math.min(92, Math.round(100 - conf + 22)));
      return {
        ...p,
        result: 'ai_generated',
        confidence: Math.max(62, aiProb),
        ai_probability_percent: aiProb,
        explanation:
          explanation +
          ` [Guard: authentic confidence ${conf}% was below ${AUTHENTIC_MIN_CONF}% — conservative AI flag.]`,
        frame_class: 'AI_GENERATED_VIDEO',
        internal_class: 'AI_GENERATED_VIDEO',
        is_synthetic_scene: true,
      };
    }
  }

  if (isAiResult && typeof p.ai_probability_percent === 'number' && p.ai_probability_percent < 50) {
    return {
      ...p,
      ai_probability_percent: Math.max(p.ai_probability_percent, conf, 52),
    };
  }

  return p;
}

function coerceBooleanFlexible(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true' || s === 'yes' || s === 'ai') return true;
    if (s === 'false' || s === 'no' || s === 'real') return false;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return v > 0.5;
  return null;
}

function tryParseSimpleVideoFrameJson(text) {
  const obj = tryExtractJsonObjectMaybe(text);
  if (!obj || typeof obj !== 'object') return null;

  let isAIRaw =
    coerceBooleanFlexible(obj.isAI) ??
    coerceBooleanFlexible(obj.is_ai) ??
    coerceBooleanFlexible(obj.generated) ??
    null;
  /** Optional standalone probability of AI-ness */
  let inlineAiPct = null;
  if (typeof obj.ai_probability_percent === 'number' && Number.isFinite(obj.ai_probability_percent)) {
    inlineAiPct = clampIntPercent(obj.ai_probability_percent, 50);
  } else if (typeof obj.aiProbability === 'number' && Number.isFinite(obj.aiProbability)) {
    inlineAiPct = clampIntPercent(obj.aiProbability, 50);
  }

  if (isAIRaw === null && inlineAiPct != null) {
    isAIRaw = inlineAiPct >= 52;
  }
  if (isAIRaw === null) return null;

  const isAI = isAIRaw;
  let confidence = clampIntPercent(obj.confidence, 70);
  const reasoning = typeof obj.reasoning === 'string' ? obj.reasoning.trim() : '';

  if (inlineAiPct != null && isAI) {
    confidence = Math.max(confidence, Math.min(96, inlineAiPct));
  }

  const ai_probability_percent = isAI
    ? inlineAiPct != null
      ? Math.max(inlineAiPct, confidence)
      : confidence
    : inlineAiPct != null
      ? Math.min(inlineAiPct, 100 - confidence)
      : 100 - confidence;

  const explanation =
    reasoning ||
    (isAI
      ? 'Model flagged synthetic or manipulated cues in this frame.'
      : 'Model assessed frame as broadly consistent with real camera footage.');

  const base = {
    result: isAI ? 'ai_generated' : 'authentic',
    confidence,
    explanation,
    ai_probability_percent,
    frame_class: isAI ? 'AI_GENERATED_VIDEO' : 'REAL_CAMERA_CAPTURE',
    detected_subject_type: 'unknown',
    internal_class: isAI ? 'AI_GENERATED_VIDEO' : 'REAL_CAMERA_CAPTURE',
    is_synthetic_scene: isAI,
    is_deepfake_or_clone: false,
    is_social_media_compressed: false,
  };

  return applyAntiFalseRealVideoFrameGuard(base);
}

/** Stricter single-frame forensic prompt for sampled video thumbnails (Gemini/OpenRouter vision). Fallback parser. */
function buildVideoFrameForensicsPrompt() {
  return `You are an expert AI video forensics analyst.

Analyze the provided frame as part of a video authenticity screening system.

Your job is to determine whether this frame appears to be:

1. real camera-captured content,
2. AI-generated synthetic video,
3. AI animation,
4. deepfake / face clone,
5. heavily edited media,
6. or inconclusive.

You must detect both:

* photorealistic deepfakes
* obviously synthetic AI-generated videos

Do not only look for face-swap artifacts. Also evaluate whether the entire scene, subject, behavior, and visual style are synthetic.

Look carefully for:

* anthropomorphic animals behaving like humans
* impossible or unrealistic subjects
* AI-generated public figure / celebrity clone appearance
* unnatural body proportions
* unstable face identity
* rubbery or floaty motion indicators
* inconsistent limbs, fingers, paws, hands, teeth, eyes, ears
* synthetic fur, skin, cloth, or hair texture
* hallucinated accessories
* inconsistent lighting and shadows
* unrealistic object interactions
* impossible physics
* diffusion-video smoothness
* generated cinematic background
* fake text or malformed logos
* CloneAI / AI app watermark hints
* TikTok AI-content style patterns
* temporal inconsistency indicators when visible from this still

Important distinction:

* TikTok watermark, compression, captions, and social media blur are NOT proof of AI by themselves — list those under non_ai_artifacts_ignored.
* But impossible synthetic subjects or generated scene content ARE strong AI evidence.

If the frame contains clearly synthetic subjects (anthropomorphic animals, generated avatars, AI-cloned public figures, impossible scenes), classify accordingly even if the frame is visually clean.

Scoring calibration (adapt to visible evidence):

* Clearly anthropomorphic animals in human roles: ai_probability_percent 85–98 unless clear evidence it is costume/puppet/stop-motion practical footage.
* AI-cloned / public-figure style with synthetic cues or CloneAI-style watermark text: ai_probability_percent 75–95.
* AI/statue/Greek philosopher / stylized CGI humans with impossible anatomy: ai_probability_percent 80–98.
* Real camera with only TikTok compression: ai_probability_percent 0–35.
* Beauty/enhancement filter mainly: ai_probability_percent 20–50 and often HEAVILY_EDITED_OR_FILTERED.

Never choose REAL_CAMERA_CAPTURE when the subject or scene itself is impossible or clearly synthetic.

If genuinely unclear (blur only, occlusion), use INCONCLUSIVE — not REAL.

Return ONLY valid JSON with EXACTLY this schema (no markdown, no code fences):

{
  "frame_class": "REAL_CAMERA_CAPTURE" | "AI_GENERATED_VIDEO" | "AI_ANIMATED_SYNTHETIC" | "DEEPFAKE_FACE_SWAP" | "AI_AVATAR_OR_CLONE" | "HEAVILY_EDITED_OR_FILTERED" | "SOCIAL_MEDIA_REUPLOAD" | "INCONCLUSIVE",
  "ui_result": "Authentic" | "AI detected" | "Suspicious" | "Inconclusive",
  "ai_probability_percent": number,
  "confidence": number,
  "evidence_strength": "weak" | "moderate" | "strong",
  "is_synthetic_scene": boolean,
  "is_deepfake_or_clone": boolean,
  "is_social_media_compressed": boolean,
  "detected_subject_type": "human" | "animal" | "anthropomorphic_animal" | "avatar" | "cartoon_or_animation" | "public_figure_clone" | "object_scene" | "unknown",
  "primary_indicators": [
    { "name": "indicator name", "severity": "low" | "medium" | "high", "explanation": "specific visible evidence" }
  ],
  "non_ai_artifacts_ignored": [ "examples: TikTok watermark", "compression" ],
  "forensic_summary": "Specific explanation tied to pixels in THIS frame."
}`;
}

async function fetchImagePredictionFromOpenAI({ imageUrl, imageBase64, mimeType }, { isVideoFrame } = {}) {
  const apiKey = typeof process.env.OPENAI_API_KEY === 'string' ? process.env.OPENAI_API_KEY.trim() : '';
  if (!isUsableOpenAiApiKey(apiKey)) {
    throw Object.assign(
      new Error(
        'OPENAI_API_KEY is missing or invalid. Add your OpenAI API key (sk-…) from https://platform.openai.com/api-keys in server/.env (or root .env).',
      ),
      { code: 'CONFIG' },
    );
  }

  const model =
    (process.env.OPENAI_VISION_MODEL ?? OPENAI_VISION_MODEL_DEFAULT).trim() || OPENAI_VISION_MODEL_DEFAULT;
  const url = imageBase64 ? `data:${mimeType};base64,${imageBase64}` : imageUrl;

  const promptText = isVideoFrame ? buildSimpleVideoFramePrompt() : buildVisionPrompt();
  const systemText = isVideoFrame
    ? 'You are a forensic video-frame analyst. Output JSON only: { "isAI": boolean, "confidence": number, "reasoning": string }.'
    : 'You are a strict image authenticity classifier. Respond with JSON only.';

  const data = await openAiChatCompletion(apiKey, {
    model,
    temperature: 0,
    max_tokens: isVideoFrame ? 1800 : 1200,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemText },
      {
        role: 'user',
        content: [
          { type: 'text', text: promptText },
          { type: 'image_url', image_url: { url } },
        ],
      },
    ],
  });

  const content = data?.choices?.[0]?.message?.content;
  let parsed = null;
  if (isVideoFrame) {
    parsed = tryParseSimpleVideoFrameJson(content) ?? tryParseVideoFramePredictionJson(content);
  }
  if (!parsed) {
    parsed = tryParsePredictionJson(content) ?? tryParseLoosePredictionText(content);
  }
  if (!parsed) {
    console.warn('[api/predict-image] OpenAI reply was not classifiable:', model, String(content).slice(0, 240));
    return {
      result: 'ai_generated',
      confidence: UNCERTAIN_REVIEW_CONFIDENCE,
      explanation:
        'The vision model could not return a structured classification; because the screening is strict, this is flagged for manual review.',
    };
  }

  const withModelNote = { ...parsed, explanation: `${parsed.explanation} (model: ${model})` };
  if (isVideoFrame) {
    return withModelNote;
  }

  return applyStrictAuthenticThreshold(withModelNote);
}

async function fetchImagePredictionFromOpenRouter({ imageUrl, imageBase64, mimeType }, { isVideoFrame } = {}) {
  const apiKey = typeof process.env.OPENROUTER_API_KEY === 'string' ? process.env.OPENROUTER_API_KEY.trim() : '';
  if (!isUsableOpenRouterApiKey(apiKey)) {
    throw Object.assign(
      new Error(
        'OPENROUTER_API_KEY is missing or still a placeholder (e.g. your_key_here). Add a real key from https://openrouter.ai/keys in server/.env, or set OPENAI_API_KEY for OpenAI vision.',
      ),
      { code: 'CONFIG' },
    );
  }

  const models = (process.env.OPENROUTER_VISION_MODEL ?? DEFAULT_VISION_MODEL)
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  if (models.length === 0) models.push(DEFAULT_MODEL);
  const url = imageBase64 ? `data:${mimeType};base64,${imageBase64}` : imageUrl;

  let lastErr = null;
  for (const model of models) {
    try {
      const promptText = isVideoFrame ? buildSimpleVideoFramePrompt() : buildVisionPrompt();
      const systemText = isVideoFrame
        ? 'You are a forensic video-frame analyst. Output JSON only: { "isAI": boolean, "confidence": number, "reasoning": string }.'
        : 'You are a strict image authenticity classifier. Respond with JSON only.';

      const data = await openRouterCompletion(apiKey, {
        model,
        temperature: 0,
        max_tokens: isVideoFrame ? 1800 : 1200,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: systemText,
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              { type: 'image_url', image_url: { url } },
            ],
          },
        ],
      });

      const content = data?.choices?.[0]?.message?.content;
      let parsed = null;
      if (isVideoFrame) {
        parsed = tryParseSimpleVideoFrameJson(content) ?? tryParseVideoFramePredictionJson(content);
      }
      if (!parsed) {
        parsed = tryParsePredictionJson(content) ?? tryParseLoosePredictionText(content);
      }
      if (!parsed) {
        console.warn('[api/predict-image] model reply was not classifiable:', model, String(content).slice(0, 240));
        return {
          result: 'ai_generated',
          confidence: UNCERTAIN_REVIEW_CONFIDENCE,
          explanation:
            'The vision model could not return a structured classification; because the screening is strict, this is flagged for manual review.',
        };
      }

      const withModelNote = { ...parsed, explanation: `${parsed.explanation} (model: ${model})` };
      if (isVideoFrame) {
        return withModelNote;
      }

      return applyStrictAuthenticThreshold(withModelNote);
    } catch (err) {
      lastErr = err;
      console.warn('[api/predict-image] model failed, trying next:', model, err instanceof Error ? err.message : err);
    }
  }

  throw lastErr ?? Object.assign(new Error('No vision model available'), { code: 'UPSTREAM_HTTP' });
}

function isGeminiQuotaOrRateLimitError(err) {
  const status = err?.status ?? err?.statusCode ?? err?.response?.status;
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /resource_exhausted|resource exhausted|quota exceeded|quotafailure|429|rate.?limit|too many requests/i.test(
    msg,
  );
}

/** Milliseconds to wait; uses Google's RetryInfo / "Please retry in Xs" when present. */
function parseGeminiSuggestedRetryMs(err) {
  const msg = err instanceof Error ? err.message : String(err);
  const inline = msg.match(/Please retry in ([0-9.]+)\s*s/i);
  if (inline) {
    return Math.min(120000, Math.ceil(Number(inline[1]) * 1000) + 100);
  }
  const delayS = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (delayS) {
    return Math.min(120000, Number(delayS[1]) * 1000 + 100);
  }
  return null;
}

function toGeminiUpstreamError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  const trimmed = msg.length > 900 ? `${msg.slice(0, 900)}…` : msg;
  return Object.assign(new Error(trimmed), { code: 'UPSTREAM_HTTP' });
}

async function withGeminiTimeout(promise, label) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(Object.assign(new Error(`${label} timed out after ${GEMINI_TIMEOUT_MS}ms`), {
        code: 'UPSTREAM_TIMEOUT',
      }));
    }, GEMINI_TIMEOUT_MS);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * @param {{ imageUrl: string; imageBase64: string; mimeType: string }} p
 * @returns {Promise<Array<{ inlineData: { mimeType: string; data: string } }>>}
 */
async function imageInlinePartsForGemini(p) {
  const { imageUrl, imageBase64, mimeType } = p;
  if (imageBase64?.trim()) {
    return [{ inlineData: { mimeType: mimeType?.trim() || 'image/jpeg', data: imageBase64.trim() } }];
  }
  const url = typeof imageUrl === 'string' ? imageUrl.trim() : '';
  if (!url) {
    throw Object.assign(new Error('Missing image for Gemini'), { code: 'CONFIG' });
  }
  if (url.startsWith('data:image')) {
    const comma = url.indexOf(',');
    if (comma === -1) throw new Error('Invalid data:image URI');
    const meta = url.slice(5, comma);
    const mt = meta.split(';')[0]?.trim() || 'image/jpeg';
    const data = url.slice(comma + 1);
    return [{ inlineData: { mimeType: mt, data } }];
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw Object.assign(new Error(`Failed to fetch image URL: ${res.status}`), { code: 'UPSTREAM_HTTP' });
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const ct = res.headers.get('content-type')?.split(';')[0]?.trim();
  const mt = ct && /^image\//i.test(ct) ? ct : 'image/jpeg';
  return [{ inlineData: { mimeType: mt, data: buf.toString('base64') } }];
}

/** Google Gemini vision for `/api/predict-image` when `GEMINI_API_KEY` is set. */
async function fetchImagePredictionFromGemini(v, { isVideoFrame } = {}) {
  const apiKey = typeof process.env.GEMINI_API_KEY === 'string' ? process.env.GEMINI_API_KEY.trim() : '';
  if (!isUsableGeminiApiKey(apiKey)) {
    throw Object.assign(new Error('GEMINI_API_KEY is not set or looks like a placeholder'), { code: 'CONFIG' });
  }

  const modelName = (process.env.GEMINI_VISION_MODEL ?? GEMINI_VISION_MODEL_DEFAULT).trim();

  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      temperature: 0,
      maxOutputTokens: GEMINI_VISION_MAX_OUTPUT_TOKENS,
      responseMimeType: 'application/json',
    },
  });

  const promptText = isVideoFrame ? buildSimpleVideoFramePrompt() : buildVisionPrompt();

  const imageParts = await imageInlinePartsForGemini(v);
  const userParts = [{ text: promptText }, ...imageParts];

  let result;
  let lastGeminiErr;
  for (let attempt = 1; attempt <= GEMINI_QUOTA_MAX_RETRIES; attempt++) {
    try {
      result = await withGeminiTimeout(
        model.generateContent({
          contents: [{ role: 'user', parts: userParts }],
        }),
        'Gemini vision',
      );
      break;
    } catch (err) {
      lastGeminiErr = err;
      if (!isGeminiQuotaOrRateLimitError(err) || attempt === GEMINI_QUOTA_MAX_RETRIES) {
        throw toGeminiUpstreamError(err);
      }
      const hinted = parseGeminiSuggestedRetryMs(err);
      const backoff = hinted ?? Math.min(45_000, 1500 * 2 ** (attempt - 1));
      console.warn(
        `[api/predict-image] Gemini rate limit / quota burst (attempt ${attempt}/${GEMINI_QUOTA_MAX_RETRIES}), waiting ${backoff}ms`,
      );
      await new Promise((r) => setTimeout(r, backoff));
    }
  }
  if (!result) {
    throw toGeminiUpstreamError(lastGeminiErr ?? new Error('Gemini vision failed'));
  }

  const text = result.response.text();
  let parsed = null;
  if (isVideoFrame) {
    parsed = tryParseSimpleVideoFrameJson(text) ?? tryParseVideoFramePredictionJson(text);
    if (!parsed) {
      const legacy = tryParsePredictionJson(text) ?? tryParseLoosePredictionText(text);
      if (legacy) parsed = legacy;
    }
    if (!parsed) {
      console.warn('[api/predict-video-frame] Gemini reply was not classifiable:', String(text).slice(0, 240));
      return {
        result: 'uncertain',
        confidence: UNCERTAIN_REVIEW_CONFIDENCE,
        explanation:
          'Video-frame forensics JSON was missing; treated as inconclusive rather than authentic. (model: ' +
          modelName +
          ')',
        ai_probability_percent: 50,
        frame_class: 'INCONCLUSIVE',
        detected_subject_type: 'unknown',
        internal_class: 'INCONCLUSIVE',
        is_synthetic_scene: false,
        is_deepfake_or_clone: false,
        is_social_media_compressed: false,
      };
    }
    return {
      ...parsed,
      explanation: `${parsed.explanation} (model: ${modelName})`,
    };
  }

  parsed = tryParsePredictionJson(text) ?? tryParseLoosePredictionText(text);
  if (!parsed) {
    console.warn('[api/predict-image] Gemini reply was not classifiable:', String(text).slice(0, 240));
    return {
      result: 'ai_generated',
      confidence: UNCERTAIN_REVIEW_CONFIDENCE,
      explanation:
        'The vision model could not return a structured classification; because the screening is strict, this is flagged for manual review.',
    };
  }

  return applyStrictAuthenticThreshold({
    ...parsed,
    explanation: `${parsed.explanation} (model: ${modelName})`,
  });
}

/**
 * Prefer OpenAI when `OPENAI_API_KEY` is set; then OpenRouter; optional Gemini if configured.
 */
async function fetchImagePredictionPrimary(v, opts = {}) {
  const isVideoFrame = opts.isVideoFrame === true;
  if (isUsableOpenAiApiKey(process.env.OPENAI_API_KEY)) {
    return fetchImagePredictionFromOpenAI(v, { isVideoFrame });
  }
  if (isUsableOpenRouterApiKey(process.env.OPENROUTER_API_KEY)) {
    return fetchImagePredictionFromOpenRouter(v, { isVideoFrame });
  }
  if (isUsableGeminiApiKey(process.env.GEMINI_API_KEY)) {
    return fetchImagePredictionFromGemini(v, { isVideoFrame });
  }
  throw Object.assign(
    new Error(
      'Set OPENAI_API_KEY (recommended) or OPENROUTER_API_KEY in server/.env for /api/predict-image (optional: GEMINI_API_KEY).',
    ),
    { code: 'CONFIG' },
  );
}

function validateResultConfidenceBody(body) {
  const { result, confidence } = body ?? {};

  if (result !== 'authentic' && result !== 'ai_generated') {
    return { error: 'Invalid or missing result; expected authentic | ai_generated.', status: 400 };
  }

  const confNum = Number(confidence);
  const safeConfidence = Number.isFinite(confNum) ? Math.max(0, Math.min(100, confNum)) : 0;

  return { result, safeConfidence };
}

/** Shared handler for POST body or GET query (?result=&confidence=). */
async function handlePredictRequest(res, body) {
  const v = validateResultConfidenceBody(body);
  if (v.error) {
    apiErrorJson(res, v.status ?? 400, 'VALIDATION_ERROR', v.error);
    return;
  }
  const { result, safeConfidence } = v;
  const startedAt = Date.now();
  const conf01 = Math.max(0, Math.min(1, safeConfidence / 100));
  const labelApi = result === 'authentic' ? 'real' : 'ai_generated';
  const fakeP = result === 'authentic' ? 1 - conf01 : conf01;
  const realP = result === 'authentic' ? conf01 : 1 - conf01;

  try {
    const { explanation } = await fetchExplanationPrimary(result, safeConfidence);
    const summary =
      result === 'authentic'
        ? `Likely authentic human content (${safeConfidence}% confidence from the image model).`
        : `Likely AI-generated or synthetic (${safeConfidence}% confidence from the image model).`;

    const reasoningLines = explanation
      ? explanation
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];
    const bundle = ensureInsightBundle(labelApi, {
      summary,
      reasoning: reasoningLines.length ? reasoningLines : undefined,
    });

    res.json({
      success: true,
      label: labelApi,
      displayLabel: bundle.displayLabel,
      confidence: conf01,
      fakeProbability: fakeP,
      realProbability: realP,
      summary: bundle.summary,
      reasoning: bundle.reasoning,
      detectedArtifacts: bundle.detectedArtifacts,
      recommendation: bundle.recommendation,
      provider: 'openai/openrouter/gemini/fallback',
      processingTimeMs: Date.now() - startedAt,
      prediction: {
        scope: 'face_image_authenticity',
        result,
        confidence: safeConfidence,
        summary,
      },
      explanation,
    });
  } catch (err) {
    const code = err?.code;
    if (code === 'CONFIG') {
      console.error('[api/predict] OPENAI_API_KEY or OPENROUTER_API_KEY is not configured');
      apiErrorJson(res, 500, 'OPENAI_NOT_CONFIGURED', 'Explanation service is not configured on this server.');
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[api/predict]', msg);
    if (code === 'UPSTREAM_HTTP' || code === 'UPSTREAM_PARSE' || code === 'PARSE_MODEL' || code === 'UPSTREAM_TIMEOUT') {
      console.warn('[api/predict] upstream unavailable; returning fallback explanation');
      const summary =
        result === 'authentic'
          ? `Likely authentic human content (${safeConfidence}% confidence from the image model).`
          : `Likely AI-generated or synthetic (${safeConfidence}% confidence from the image model).`;
      const expl = fallbackExplanation(result, safeConfidence);
      const reasoningLines = expl
        ? expl
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 8)
        : [];
      const bundle = ensureInsightBundle(labelApi, {
        summary,
        reasoning: reasoningLines.length ? reasoningLines : undefined,
      });
      res.json({
        success: true,
        label: labelApi,
        displayLabel: bundle.displayLabel,
        confidence: conf01,
        fakeProbability: fakeP,
        realProbability: realP,
        summary: bundle.summary,
        reasoning: bundle.reasoning,
        detectedArtifacts: bundle.detectedArtifacts,
        recommendation: bundle.recommendation,
        provider: 'fallback',
        processingTimeMs: Date.now() - startedAt,
        prediction: {
          scope: 'face_image_authenticity',
          result,
          confidence: safeConfidence,
          summary,
        },
        explanation: expl,
        warning: 'Explanation provider was unavailable, so a local fallback explanation was used.',
      });
      return;
    }
    apiErrorJson(res, 500, 'OPENAI_ERROR', 'Could not generate an explanation. Please try again.');
  }
}

async function handleExplainRequest(res, body) {
  const v = validateResultConfidenceBody(body);
  if (v.error) {
    apiErrorJson(res, v.status ?? 400, 'VALIDATION_ERROR', v.error);
    return;
  }
  const { result, safeConfidence } = v;

  try {
    const { explanation } = await fetchExplanationPrimary(result, safeConfidence);
    res.json({ explanation });
  } catch (err) {
    const code = err?.code;
    if (code === 'CONFIG') {
      console.error('[api/explain] OPENAI_API_KEY or OPENROUTER_API_KEY is not configured');
      apiErrorJson(res, 500, 'OPENAI_NOT_CONFIGURED', 'Explanation service is not configured on this server.');
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[api/explain]', msg);
    if (code === 'UPSTREAM_HTTP' || code === 'UPSTREAM_PARSE' || code === 'PARSE_MODEL' || code === 'UPSTREAM_TIMEOUT') {
      console.warn('[api/explain] upstream unavailable; returning fallback explanation');
      res.json({
        explanation: fallbackExplanation(result, safeConfidence),
        warning: 'Explanation provider was unavailable, so a local fallback explanation was used.',
      });
      return;
    }
    apiErrorJson(res, 500, 'OPENAI_ERROR', 'Could not generate an explanation. Please try again.');
  }
}

/**
 * Bare GET returns help JSON. GET with ?result=&confidence= runs the same logic as POST (browser-friendly).
 */
app.get('/api/predict', async (req, res) => {
  const qr = typeof req.query.result === 'string' ? req.query.result : undefined;
  const qc = req.query.confidence;
  if (
    qr != null &&
    qc !== undefined &&
    (qr === 'authentic' || qr === 'ai_generated')
  ) {
    await handlePredictRequest(res, { result: qr, confidence: qc });
    return;
  }

  const hostSample = `${req.protocol}://${req.get('host')}`;
  res.status(200).json({
    message: '/api/predict opened in the browser sends GET.',
    integrationsUse: 'Prefer POST with a JSON body for the Expo app.',
    hint: 'Add query params to run a prediction from the address bar:',
    browserExampleUrl: `${hostSample}/api/predict?result=authentic&confidence=82`,
    exampleCli: 'From backend folder: npm run smoke-predict (or npm run backend:smoke-predict from app root)',
    postExample: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { result: 'authentic', confidence: 82 },
    },
  });
});

/** Face/content image verdict aligned with on-device classifier + LLM narrative. */
app.post('/api/predict', async (req, res) => {
  await handlePredictRequest(res, req.body);
});

app.post('/api/predict-image', predictImageUpload.single('image'), handlePredictImagePost);
/**
 * Same vision pipeline as /api/predict-image; sets `liveMode: true` for server-side throttling.
 * Android live capture should POST here (JSON body with imageBase64 + mimeType).
 */
app.post('/api/predict-live-frame', (req, res) => {
  const prev = req.body && typeof req.body === 'object' ? req.body : {};
  req.body = { ...prev, liveMode: true };
  return handlePredictImagePost(req, res);
});
app.post('/api/predict-video-frame', handlePredictVideoFramePost);

const COMPRESSION_ONLY_NOT_AI =
  'Social media compression, TikTok watermark, and captions were ignored as standalone AI evidence when no synthetic content was present.';

function confidenceTo01FromLegacy(n) {
  let x = Number(n);
  if (!Number.isFinite(x)) return 0.55;
  if (x > 1.0001) x = Math.max(0, Math.min(1, x / 100));
  return Math.max(0, Math.min(1, x));
}

function buildImageExplanationFromScreening(s) {
  const parts = [s.summary];
  if (s.riskFactors?.length) {
    parts.push('', 'Risk factors:', ...s.riskFactors.map((r) => `• ${r}`));
  }
  if (s.authenticitySignals?.length) {
    parts.push('', 'Authenticity signals:', ...s.authenticitySignals.map((r) => `• ${r}`));
  }
  if (s.limitations?.length) {
    parts.push('', 'Limitations:', ...s.limitations.map((r) => `• ${r}`));
  }
  return parts.join('\n');
}

function legacyBinaryPredictionToScreening(prediction, modelLabel) {
  const conf01 = confidenceTo01FromLegacy(prediction.confidence);
  const isAi = prediction.result === 'ai_generated';
  const uncertain = prediction.result === 'uncertain';
  const verdict = isAi ? 'likely_ai_generated' : uncertain ? 'inconclusive' : 'authentic';
  const summary =
    prediction.result === 'authentic'
      ? `Vision model: likely authentic (${Math.round(conf01 * 100)}% confidence in this label).`
      : isAi
        ? `Vision model: likely AI-generated or manipulated (${Math.round(conf01 * 100)}% confidence in this label).`
        : `Vision model: inconclusive (${Math.round(conf01 * 100)}% confidence).`;
  return {
    verdict,
    confidence: conf01,
    summary,
    riskFactors: isAi ? ['Model output indicated synthetic or manipulated content.'] : [],
    authenticitySignals: verdict === 'authentic' ? ['Model output leaned toward a real photograph or benign capture.'] : [],
    limitations: [
      'This response used a legacy binary vision path; structured fields are approximate.',
      'Results are probabilistic and not forensic proof.',
    ],
    model: modelLabel,
  };
}

/** Maps structured pipeline output to the legacy four-way screening shape (UI / DB compatibility). */
function structuredPipelineToScreening(pipeline) {
  const verdict = structuredLabelToLegacyVerdict(pipeline.label);
  const model = pipeline.model || 'unknown';
  const summary =
    (typeof pipeline.summary === 'string' && pipeline.summary.trim()) ||
    (Array.isArray(pipeline.reasoning) && pipeline.reasoning.length
      ? pipeline.reasoning.slice(0, 4).join(' ')
      : '') ||
    `Structured screening: ${pipeline.label} (fakeP=${(pipeline.fakeProbability ?? 0).toFixed(2)}, realP=${(pipeline.realProbability ?? 0).toFixed(2)}).`;
  const riskFactors =
    pipeline.label === 'ai_generated' && pipeline.detectedArtifacts?.length
      ? pipeline.detectedArtifacts.slice(0, 12)
      : pipeline.label === 'ai_generated'
        ? (pipeline.reasoning || []).slice(0, 8)
        : (pipeline.detectedArtifacts || []).slice(0, 6);
  const authenticitySignals =
    pipeline.label === 'real' ? (pipeline.reasoning || []).slice(0, 8) : [];
  return {
    verdict,
    confidence: pipeline.confidence,
    summary,
    riskFactors,
    authenticitySignals,
    limitations: ['Probabilistic visual screening only; not forensic or legal proof.'],
    model,
  };
}

function buildPredictImageApiResponse(screening, legacyResult, legacyConfidencePct, pipeline) {
  const summaryLine =
    legacyResult === 'authentic'
      ? `Vision model: likely authentic (${Math.round(legacyConfidencePct)}% confidence).`
      : legacyResult === 'ai_generated'
        ? `Vision model: likely AI-generated or manipulated (${Math.round(legacyConfidencePct)}% confidence).`
        : `Vision model: inconclusive (${Math.round(legacyConfidencePct)}% confidence).`;

  const p = pipeline || {};
  const label =
    typeof p.label === 'string'
      ? p.label
      : legacyResult === 'ai_generated'
        ? 'ai_generated'
        : legacyResult === 'authentic'
          ? 'real'
          : 'uncertain';

  const reasoningArr = Array.isArray(p.reasoning) && p.reasoning.length
    ? p.reasoning
    : buildFallbackReasoning(typeof label === 'string' ? label : 'uncertain');
  const artifactsArr = Array.isArray(p.detectedArtifacts) ? p.detectedArtifacts : [];
  const apiSummary =
    (typeof p.summary === 'string' && p.summary.trim()) ||
    screening.summary ||
    (reasoningArr.length ? reasoningArr.slice(0, 2).join(' ') : '');

  const insightPack = ensureInsightBundle(typeof label === 'string' ? label : 'uncertain', {
    summary: apiSummary,
    reasoning: reasoningArr,
    detectedArtifacts: artifactsArr,
    recommendation: typeof p.recommendation === 'string' ? p.recommendation : undefined,
  });
  const displayLabel =
    typeof p.displayLabel === 'string' && p.displayLabel.trim()
      ? p.displayLabel.trim()
      : insightPack.displayLabel;
  const recommendation = insightPack.recommendation;

  return {
    success: true,
    type: 'image',
    label,
    displayLabel,
    confidence: typeof p.confidence === 'number' ? p.confidence : screening.confidence,
    fakeProbability: typeof p.fakeProbability === 'number' ? p.fakeProbability : 1 - screening.confidence,
    realProbability: typeof p.realProbability === 'number' ? p.realProbability : screening.confidence,
    summary: insightPack.summary,
    reasoning: insightPack.reasoning,
    detectedArtifacts: insightPack.detectedArtifacts,
    recommendation,
    provider: typeof p.provider === 'string' ? p.provider : 'unknown',
    processingTimeMs: typeof p.processingTimeMs === 'number' ? p.processingTimeMs : 0,
    verdict: screening.verdict,
    summary: apiSummary,
    riskFactors: screening.riskFactors,
    authenticitySignals: screening.authenticitySignals,
    limitations: screening.limitations,
    model: screening.model,
    result: legacyResult,
    explanation: buildImageExplanationFromScreening(screening),
    source: 'cloud_api',
    prediction: {
      scope: 'vision_image_authenticity',
      result: legacyResult,
      confidence: Math.round(Math.max(0, Math.min(100, legacyConfidencePct))),
      summary: summaryLine,
    },
  };
}

async function handlePredictImagePost(req, res) {
  const startedAt = Date.now();
  try {
    if (req.file && Buffer.isBuffer(req.file.buffer)) {
      const mt =
        req.file.mimetype && /^image\/(jpeg|jpg|png|webp)$/i.test(req.file.mimetype)
          ? req.file.mimetype
          : 'image/jpeg';
      req.body = { imageBase64: req.file.buffer.toString('base64'), mimeType: mt };
    }

    const v = validateImagePredictionBody(req.body);
    if (v.error) {
      apiErrorJson(res, v.status ?? 400, 'VALIDATION_ERROR', v.error);
      return;
    }

    const liveMode = req.body && req.body.liveMode === true;
    if (liveMode) {
      const rl = checkLiveModeRateLimit(req);
      if (!rl.ok) {
        apiErrorJson(res, 429, rl.code, rl.message);
        return;
      }
    }

    try {
      const inputMime = v.mimeType || 'image/jpeg';
      const provider = visionProviderSummary();
      let pipeline;
      let screening;

      if (isUsableOpenAiApiKey(process.env.OPENAI_API_KEY)) {
        const apiKey = String(process.env.OPENAI_API_KEY ?? '').trim();
        const imageDataUrl = v.imageBase64 ? `data:${v.mimeType};base64,${v.imageBase64}` : v.imageUrl;
        pipeline = await runStructuredOpenAiImageVision({
          apiKey,
          imageDataUrl,
          timeoutMs: OPENAI_TIMEOUT_MS,
        });
        screening = structuredPipelineToScreening(pipeline);
        if (process.env.NODE_ENV !== 'production') {
          console.log('[api/predict-image] mime=', inputMime, 'provider=openai');
          console.log('[api/predict-image] raw model (trunc)=', String(pipeline.rawModelOutput || '').slice(0, 400));
          console.log('[api/predict-image] parsed=', pipeline.parsedModel);
          console.log(
            '[api/predict-image] normalized=',
            JSON.stringify({
              label: pipeline.label,
              confidence: pipeline.confidence,
              fakeProbability: pipeline.fakeProbability,
              realProbability: pipeline.realProbability,
              summaryPresent: Boolean(
                typeof pipeline.summary === 'string' && pipeline.summary.trim(),
              ),
              reasoningCount: Array.isArray(pipeline.reasoning) ? pipeline.reasoning.length : 0,
              artifactsCount: Array.isArray(pipeline.detectedArtifacts) ? pipeline.detectedArtifacts.length : 0,
              recommendationPresent: Boolean(
                typeof pipeline.recommendation === 'string' && pipeline.recommendation.trim(),
              ),
            }),
          );
        }
      } else {
        const prediction = await fetchImagePredictionPrimary(v);
        const modelLabel =
          visionProviderSummary() === 'gemini'
            ? (process.env.GEMINI_VISION_MODEL ?? GEMINI_VISION_MODEL_DEFAULT).trim()
            : visionProviderSummary() === 'openrouter'
              ? String(process.env.OPENROUTER_VISION_MODEL ?? DEFAULT_VISION_MODEL).split(',')[0]?.trim() ||
                DEFAULT_MODEL
              : 'legacy-vision';
        pipeline = {
          ...legacyBinaryToStructured(prediction, provider),
          model: modelLabel,
          processingTimeMs: 0,
        };
        screening = structuredPipelineToScreening(pipeline);
        if (process.env.NODE_ENV !== 'production') {
          console.log('[api/predict-image] mime=', inputMime, 'provider=', provider, 'legacy path');
          console.log(
            '[api/predict-image] normalized=',
            JSON.stringify({
              label: pipeline.label,
              fakeProbability: pipeline.fakeProbability,
              realProbability: pipeline.realProbability,
            }),
          );
        }
      }

      const legacyResult = structuredLabelToImageLegacyResult(pipeline.label);
      const legacyConfidencePct = Math.round(Math.max(0, Math.min(100, pipeline.confidence * 100)));
      const body = buildPredictImageApiResponse(screening, legacyResult, legacyConfidencePct, pipeline);
      if (process.env.NODE_ENV !== 'production') {
        console.log(
          '[api/predict-image] final response insight',
          JSON.stringify({
            label: body.label,
            displayLabel: body.displayLabel,
            summaryPresent: Boolean(body.summary?.trim()),
            reasoningCount: Array.isArray(body.reasoning) ? body.reasoning.length : 0,
            artifactsCount: Array.isArray(body.detectedArtifacts) ? body.detectedArtifacts.length : 0,
            recommendationPresent: Boolean(body.recommendation?.trim()),
          }),
        );
      }
      res.json(body);
    } catch (err) {
      const code = err?.code;
      if (code === 'CONFIG') {
        if (!loggedPredictImageConfigMissing) {
          loggedPredictImageConfigMissing = true;
          console.error(
            '[api/predict-image] Set OPENAI_API_KEY or OPENROUTER_API_KEY in server/.env (save the file, then restart the server).',
          );
        }
        apiErrorJson(
          res,
          500,
          'OPENAI_NOT_CONFIGURED',
          'AI analysis is not configured. Add OPENAI_API_KEY to server/.env and restart the backend.',
        );
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[api/predict-image]', msg);
      if (code === 'UPSTREAM_HTTP' && Number(err?.status) === 401) {
        apiErrorJson(
          res,
          401,
          'OPENAI_AUTH',
          'OpenAI rejected the API key or token. Check OPENAI_API_KEY in server/.env and restart the server.',
        );
        return;
      }
      if (code === 'UPSTREAM_HTTP' || code === 'UPSTREAM_PARSE' || code === 'PARSE_MODEL' || code === 'UPSTREAM_TIMEOUT') {
        const fallbackPipeline = {
          label: 'uncertain',
          confidence: 0.5,
          fakeProbability: 0.5,
          realProbability: 0.5,
          provider: 'fallback',
          model: '',
          processingTimeMs: Date.now() - startedAt,
          ...ensureInsightBundle('uncertain', {
            summary: 'AI analysis was unavailable; returning an uncertain result with generic guidance.',
          }),
        };
        const screening = structuredPipelineToScreening(fallbackPipeline);
        const body = buildPredictImageApiResponse(screening, 'uncertain', 50, fallbackPipeline);
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[api/predict-image] upstream error — uncertain fallback:', msg);
        }
        res.status(200).json(body);
        return;
      }
      apiErrorJson(res, 500, 'OPENAI_ERROR', 'AI analysis failed. Please try again.');
    }
  } finally {
    logVisionRouteTiming('[api/predict-image]', startedAt);
  }
}

async function handlePredictVideoFramePost(req, res) {
  const startedAt = Date.now();
  try {
    const v = validateImagePredictionBody(req.body);
    if (v.error) {
      apiErrorJson(res, v.status ?? 400, 'VALIDATION_ERROR', v.error);
      return;
    }

    try {
      const inputMime = v.mimeType || 'image/jpeg';
      const provider = visionProviderSummary();

      if (isUsableOpenAiApiKey(process.env.OPENAI_API_KEY)) {
        const apiKey = String(process.env.OPENAI_API_KEY ?? '').trim();
        const imageDataUrl = v.imageBase64 ? `data:${v.mimeType};base64,${v.imageBase64}` : v.imageUrl;
        const pipeline = await analyzeMediaWithVisionAI({
          apiKey,
          imageDataUrl,
          timeoutMs: OPENAI_TIMEOUT_MS,
          mediaType: 'video_frame',
          frameMeta: { frameIndex: 0, timestampMs: 0 },
          providerId: 'openai',
        });
        const legacyResult = structuredLabelToImageLegacyResult(pipeline.label);
        const safeAi = Math.round(Math.max(0, Math.min(100, pipeline.fakeProbability * 100)));
        const summary =
          legacyResult === 'authentic'
            ? `Video frame: likely real camera capture (${Math.round(pipeline.confidence * 100)}% confidence).`
            : legacyResult === 'uncertain'
              ? `Video frame: inconclusive (${Math.round(pipeline.confidence * 100)}% confidence).`
              : `Video frame: likely AI-generated or synthetic (${Math.round(pipeline.confidence * 100)}% confidence).`;
        const reasoningArr = Array.isArray(pipeline.reasoning) ? pipeline.reasoning : [];
        const artifactsArr = Array.isArray(pipeline.detectedArtifacts) ? pipeline.detectedArtifacts : [];
        const frameSummary =
          (typeof pipeline.summary === 'string' && pipeline.summary.trim()) ||
          (reasoningArr.length ? reasoningArr.slice(0, 2).join(' ') : summary);
        const explanationText =
          reasoningArr.length > 0
            ? reasoningArr.join('\n')
            : typeof pipeline.summary === 'string' && pipeline.summary.trim()
              ? pipeline.summary.trim()
              : summary;
        if (process.env.NODE_ENV !== 'production') {
          console.log('[api/predict-video-frame] mime=', inputMime, 'provider=openai structured');
          console.log('[api/predict-video-frame] label=', pipeline.label, 'fakeP=', pipeline.fakeProbability);
          console.log(
            '[api/predict-video-frame] insight counts',
            JSON.stringify({
              summaryPresent: Boolean(typeof pipeline.summary === 'string' && pipeline.summary.trim()),
              reasoningCount: reasoningArr.length,
              artifactsCount: artifactsArr.length,
            }),
          );
        }
        res.json({
          success: true,
          result: legacyResult,
          label: pipeline.label,
          displayLabel: pipeline.displayLabel,
          confidence: pipeline.confidence,
          fakeProbability: pipeline.fakeProbability,
          realProbability: pipeline.realProbability,
          reasoning: reasoningArr.length ? reasoningArr : buildFallbackReasoning(pipeline.label),
          detectedArtifacts: artifactsArr,
          summary: frameSummary,
          recommendation: pipeline.recommendation,
          provider: pipeline.provider,
          processingTimeMs: pipeline.processingTimeMs,
          explanation: explanationText,
          isAI: legacyResult === 'ai_generated',
          ai_probability_percent: safeAi,
          frame_class: legacyResult === 'ai_generated' ? 'AI_GENERATED_VIDEO' : 'REAL_CAMERA_CAPTURE',
          detected_subject_type: 'unknown',
          internal_class: legacyResult === 'ai_generated' ? 'AI_GENERATED_VIDEO' : 'REAL_CAMERA_CAPTURE',
          is_synthetic_scene: legacyResult === 'ai_generated',
          is_deepfake_or_clone: false,
          is_social_media_compressed: false,
          compression_warning: COMPRESSION_ONLY_NOT_AI,
          source_context: 'tiktok_or_social_media',
          source: 'cloud_api',
          prediction: {
            scope: 'video_frame_ai_forensics',
            result: legacyResult,
            confidence: Math.round(pipeline.confidence * 100),
            summary: frameSummary,
          },
        });
        return;
      }

      const prediction = await fetchImagePredictionPrimary(v, { isVideoFrame: true });
      const aiPct = Number(prediction.ai_probability_percent);
      const safeAi = Number.isFinite(aiPct) ? Math.round(Math.max(0, Math.min(100, aiPct))) : null;
      const summary =
        prediction.result === 'authentic'
          ? `Video frame: likely real camera capture (${Math.round(prediction.confidence)}% confidence).`
          : prediction.result === 'uncertain'
            ? `Video frame: inconclusive (${Math.round(prediction.confidence)}% confidence).`
            : `Video frame: likely AI-generated or synthetic (${Math.round(prediction.confidence)}% confidence).`;
      const confNum = Number(prediction.confidence);
      let conf01 = Number.isFinite(confNum) ? confNum : 0.55;
      if (conf01 > 1.0001) conf01 = Math.max(0, Math.min(1, conf01 / 100));
      conf01 = Math.max(0, Math.min(1, conf01));
      const sl =
        prediction.result === 'ai_generated'
          ? 'ai_generated'
          : prediction.result === 'authentic'
            ? 'real'
            : 'uncertain';
      const expl = typeof prediction.explanation === 'string' ? prediction.explanation.trim() : '';
      const bundle = ensureInsightBundle(sl, {
        summary,
        reasoning: expl ? [expl.slice(0, 800)] : undefined,
      });

      res.json({
        success: true,
        result: prediction.result,
        label: sl,
        displayLabel: bundle.displayLabel,
        confidence: conf01,
        fakeProbability: sl === 'ai_generated' ? conf01 : 1 - conf01,
        realProbability: sl === 'real' ? conf01 : 1 - conf01,
        reasoning: bundle.reasoning,
        detectedArtifacts: bundle.detectedArtifacts,
        summary: bundle.summary,
        recommendation: bundle.recommendation,
        explanation: expl || bundle.summary,
        isAI: prediction.result === 'ai_generated',
        ai_probability_percent: safeAi ?? undefined,
        frame_class: prediction.frame_class,
        detected_subject_type: prediction.detected_subject_type,
        internal_class: prediction.internal_class ?? prediction.frame_class,
        is_synthetic_scene: prediction.is_synthetic_scene,
        is_deepfake_or_clone: prediction.is_deepfake_or_clone,
        is_social_media_compressed: prediction.is_social_media_compressed,
        compression_warning: COMPRESSION_ONLY_NOT_AI,
        source_context: 'tiktok_or_social_media',
        source: 'cloud_api',
        provider: visionProviderSummary(),
        processingTimeMs: 0,
        prediction: {
          scope: 'video_frame_ai_forensics',
          result: prediction.result,
          confidence: Math.round(conf01 * 100),
          summary,
        },
      });
    } catch (err) {
      const code = err?.code;
      if (code === 'CONFIG') {
        if (!loggedPredictImageConfigMissing) {
          loggedPredictImageConfigMissing = true;
          console.error(
            '[api/predict-video-frame] Set OPENAI_API_KEY or OPENROUTER_API_KEY in server/.env (save the file, then restart the server).',
          );
        }
        apiErrorJson(
          res,
          500,
          'OPENAI_NOT_CONFIGURED',
          'AI analysis is not configured. Add OPENAI_API_KEY to server/.env and restart the backend.',
        );
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[api/predict-video-frame]', msg);
      if (code === 'UPSTREAM_HTTP' && Number(err?.status) === 401) {
        apiErrorJson(
          res,
          401,
          'OPENAI_AUTH',
          'OpenAI rejected the API key or token. Check OPENAI_API_KEY in server/.env and restart the server.',
        );
        return;
      }
      if (code === 'UPSTREAM_HTTP' || code === 'UPSTREAM_PARSE' || code === 'PARSE_MODEL' || code === 'UPSTREAM_TIMEOUT') {
        const fb = ensureInsightBundle('uncertain', {
          summary: 'AI analysis was unavailable for this frame; returning an uncertain result.',
        });
        res.status(200).json({
          success: true,
          result: 'uncertain',
          label: 'uncertain',
          displayLabel: fb.displayLabel,
          confidence: 0.5,
          fakeProbability: 0.5,
          realProbability: 0.5,
          reasoning: fb.reasoning,
          detectedArtifacts: fb.detectedArtifacts,
          summary: fb.summary,
          recommendation: fb.recommendation,
          explanation: fb.summary,
          isAI: false,
          provider: 'fallback',
          processingTimeMs: Date.now() - startedAt,
          compression_warning: COMPRESSION_ONLY_NOT_AI,
          source_context: 'tiktok_or_social_media',
          source: 'cloud_api',
          prediction: {
            scope: 'video_frame_ai_forensics',
            result: 'uncertain',
            confidence: 50,
            summary: fb.summary,
          },
        });
        return;
      }
      apiErrorJson(res, 500, 'OPENAI_ERROR', 'AI analysis failed. Please try again.');
    }
  } finally {
    logVisionRouteTiming('[api/predict-video-frame]', startedAt);
  }
}

/** Max frames accepted per /api/predict-video batch (cost / latency guard). */
const PREDICT_VIDEO_MAX_FRAMES = 28;
/** OpenAI multi-image batch path: cap images per request (latency / model limits). */
const PREDICT_VIDEO_OPENAI_BATCH_MAX = 12;
/** ~2.6MB base64 per frame — keeps total request bounded. */
const PREDICT_VIDEO_MAX_B64_CHARS_PER_FRAME = 2_800_000;
const PREDICT_VIDEO_FRAME_CONCURRENCY = 2;

/**
 * Per-frame prompt for batched video screening + structured "AI video parameter" hints.
 * AI-generated media detection is probabilistic; labels are screening hints, not proof.
 */
function buildVideoPredictPerFramePrompt(meta) {
  const vm = meta.videoMeta && typeof meta.videoMeta === 'object' ? meta.videoMeta : {};
  const metaLine =
    `Video metadata (may be incomplete): durationMs=${typeof vm.durationMs === 'number' ? vm.durationMs : 'unknown'}, aspectRatio=${typeof vm.aspectRatio === 'string' ? vm.aspectRatio : 'unknown'}, fps=${typeof vm.fps === 'string' || typeof vm.fps === 'number' ? String(vm.fps) : 'unknown'}.\n`;
  return (
    `You assist with probabilistic screening for potentially AI-generated or manipulated video.\n` +
    `You must NOT claim certainty, legal proof, or "100% accuracy". Prefer "inconclusive" when evidence is weak.\n` +
    `Use "likely_ai_generated" rather than "fake". Do NOT classify from cinematic, sharp, stabilized, color-graded, shallow-DoF, or professionally edited look alone — real productions can look polished.\n` +
    `Prefer "likely_ai_generated" only when multiple independent strong cues appear in THIS still (hands/fingers, face stability, texture, lighting/shadow mismatches, morphing edges, identity drift hints, implausible optics); prefer "inconclusive" when evidence is weak or could be compression.\n` +
    `Consider visible cues only: temporal hints inferable from one frame (e.g. duplicated/warped elements), face/hands, object persistence, background stability, lighting/shadows, texture vs oversmoothing, compression vs generative uniformity, motion blur plausibility — do not invent motion you cannot see.\n` +
    `Compare this still against typical AI-generation style parameters (scene, subject, camera, lighting, quality).\n\n` +
    metaLine +
    `This is ONE sampled frame at timestampMs=${meta.timestampMs} (frameIndex=${meta.frameIndex}). Other frames exist but are not shown — avoid claiming temporal inconsistency unless you see a clear single-frame artifact that often varies in AI output.\n\n` +
    `Consider (when visible): overly perfect lighting, unnatural shallow DoF, limb/hand/face anomalies, duplicated background people, shadow/reflection inconsistencies, unnaturally smooth stabilized motion (infer cautiously from one still), unrealistic texture, synthetic rendering feel.\n\n` +
    `Choose exactly one label:\n` +
    `- authentic — broadly consistent with conventional camera capture\n` +
    `- suspicious — mixed or ambiguous cues (could include heavy filters or re-encoding)\n` +
    `- likely_ai_generated — multiple strong synthetic / generative indicators visible in pixels\n` +
    `- inconclusive — insufficient visible evidence from this still alone\n\n` +
    `Return ONLY valid JSON (no markdown) with keys:\n` +
    `"frameIndex" (number, must be ${meta.frameIndex}),\n` +
    `"timestampMs" (number, must be ${meta.timestampMs}),\n` +
    `"label" ("authentic"|"suspicious"|"likely_ai_generated"|"inconclusive"),\n` +
    `"confidence" (number 0–1, conservative — use lower values when unsure),\n` +
    `"reasons" (array of up to 6 short strings),\n` +
    `"visualSignals" (array of up to 6 short strings describing visible cues),\n` +
    `"observations" (array of up to 8 short evidence strings for this frame),\n` +
    `"parameterMatches" (array of up to 8 short strings: which generation-style parameters this frame seems to resemble, e.g. "studio three-point lighting"),\n` +
    `"aiIndicators" (array of up to 8 short strings: suspected AI/synthetic indicators on THIS frame),\n` +
    `"scene" (object): location, timeOfDay, environment (array of strings), visibleActivity, aiIndicators (array of strings),\n` +
    `"subject" (object): characters, clothing, behavior, naturalnessIssues (array of strings),\n` +
    `"camera" (object): movement, framing, depthOfField, motionQuality, aiIndicators (array of strings),\n` +
    `"lighting" (object): lightingType, mood, colorStyle, inconsistencies (array of strings),\n` +
    `"quality" (object): visualStyle, detailLevel, renderingQuality, duration, aspectRatio, fps, aiIndicators (array of strings).\n` +
    `Use empty string "" or empty arrays when unknown. Be conservative; use "inconclusive" label when cues are weak.\n`
  );
}

function normalizeVideoPredictLabel(raw) {
  if (typeof raw !== 'string') return 'inconclusive';
  let s = raw.trim().toLowerCase().replace(/\s+/g, '_');
  if (s === 'likely_ai' || s === 'ai_generated' || s === 'ai-generated') return 'likely_ai_generated';
  if (s.includes('likely') && s.includes('ai')) return 'likely_ai_generated';
  if (s.includes('suspic')) return 'suspicious';
  if (s === 'real' || s === 'genuine' || s.includes('authentic')) return 'authentic';
  if (s.includes('inconclusive') || s === 'uncertain' || s === 'unknown') return 'inconclusive';
  const allowed = new Set(['authentic', 'suspicious', 'likely_ai_generated', 'inconclusive']);
  return allowed.has(s) ? s : 'inconclusive';
}

function strArr(v, max = 10) {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter(Boolean)
    .slice(0, max);
}

function strField(v) {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, 600);
}

function parseSceneSlice(o) {
  if (!o || typeof o !== 'object') return null;
  return {
    location: strField(o.location),
    timeOfDay: strField(o.timeOfDay),
    environment: strArr(o.environment, 12),
    visibleActivity: strField(o.visibleActivity),
    aiIndicators: strArr(o.aiIndicators, 12),
  };
}

function parseSubjectSlice(o) {
  if (!o || typeof o !== 'object') return null;
  return {
    characters: strField(o.characters),
    clothing: strField(o.clothing),
    behavior: strField(o.behavior),
    naturalnessIssues: strArr(o.naturalnessIssues, 12),
  };
}

function parseCameraSlice(o) {
  if (!o || typeof o !== 'object') return null;
  return {
    movement: strField(o.movement),
    framing: strField(o.framing),
    depthOfField: strField(o.depthOfField),
    motionQuality: strField(o.motionQuality),
    aiIndicators: strArr(o.aiIndicators, 12),
  };
}

function parseLightingSlice(o) {
  if (!o || typeof o !== 'object') return null;
  return {
    lightingType: strField(o.lightingType),
    mood: strField(o.mood),
    colorStyle: strField(o.colorStyle),
    inconsistencies: strArr(o.inconsistencies, 12),
  };
}

function parseQualitySlice(o) {
  if (!o || typeof o !== 'object') return null;
  return {
    visualStyle: strField(o.visualStyle),
    detailLevel: strField(o.detailLevel),
    renderingQuality: strField(o.renderingQuality),
    duration: strField(o.duration),
    aspectRatio: strField(o.aspectRatio),
    fps: strField(o.fps),
    aiIndicators: strArr(o.aiIndicators, 12),
  };
}

function emptyParameterAnalysis() {
  return {
    scene: {
      location: '',
      timeOfDay: '',
      environment: [],
      visibleActivity: '',
      aiIndicators: [],
    },
    subject: {
      characters: '',
      clothing: '',
      behavior: '',
      naturalnessIssues: [],
    },
    camera: {
      movement: '',
      framing: '',
      depthOfField: '',
      motionQuality: '',
      aiIndicators: [],
    },
    lighting: {
      lightingType: '',
      mood: '',
      colorStyle: '',
      inconsistencies: [],
    },
    quality: {
      visualStyle: '',
      detailLevel: '',
      renderingQuality: '',
      duration: '',
      aspectRatio: '',
      fps: '',
      aiIndicators: [],
    },
  };
}

function uniqJoinStrings(values, maxDistinct = 4) {
  const seen = new Set();
  const out = [];
  for (const v of values) {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= maxDistinct) break;
  }
  if (out.length === 0) return '';
  if (out.length === 1) return out[0];
  return out.join(' · ');
}

function mergeStringList(into, additions, cap = 24) {
  const set = new Set(into);
  for (const a of additions) {
    if (typeof a !== 'string') continue;
    const t = a.trim();
    if (!t) continue;
    set.add(t);
    if (set.size >= cap) break;
  }
  return [...set].slice(0, cap);
}

function mergeParameterAnalysisFromFrames(frameRows, videoMeta) {
  const out = emptyParameterAnalysis();
  const scenes = [];
  const times = [];
  const envs = [];
  const acts = [];
  const sceneAi = [];
  const chars = [];
  const cloth = [];
  const beh = [];
  const nat = [];
  const mov = [];
  const fram = [];
  const dof = [];
  const mot = [];
  const camAi = [];
  const lt = [];
  const mood = [];
  const col = [];
  const inc = [];
  const vs = [];
  const det = [];
  const ren = [];
  const dur = [];
  const ar = [];
  const fps = [];
  const qualAi = [];

  for (const f of frameRows) {
    const s = f.paramSlice?.scene;
    const su = f.paramSlice?.subject;
    const c = f.paramSlice?.camera;
    const l = f.paramSlice?.lighting;
    const q = f.paramSlice?.quality;
    if (s) {
      if (s.location) scenes.push(s.location);
      if (s.timeOfDay) times.push(s.timeOfDay);
      envs.push(...(s.environment || []));
      if (s.visibleActivity) acts.push(s.visibleActivity);
      sceneAi.push(...(s.aiIndicators || []));
    }
    if (su) {
      if (su.characters) chars.push(su.characters);
      if (su.clothing) cloth.push(su.clothing);
      if (su.behavior) beh.push(su.behavior);
      nat.push(...(su.naturalnessIssues || []));
    }
    if (c) {
      if (c.movement) mov.push(c.movement);
      if (c.framing) fram.push(c.framing);
      if (c.depthOfField) dof.push(c.depthOfField);
      if (c.motionQuality) mot.push(c.motionQuality);
      camAi.push(...(c.aiIndicators || []));
    }
    if (l) {
      if (l.lightingType) lt.push(l.lightingType);
      if (l.mood) mood.push(l.mood);
      if (l.colorStyle) col.push(l.colorStyle);
      inc.push(...(l.inconsistencies || []));
    }
    if (q) {
      if (q.visualStyle) vs.push(q.visualStyle);
      if (q.detailLevel) det.push(q.detailLevel);
      if (q.renderingQuality) ren.push(q.renderingQuality);
      if (q.duration) dur.push(q.duration);
      if (q.aspectRatio) ar.push(q.aspectRatio);
      if (q.fps) fps.push(q.fps);
      qualAi.push(...(q.aiIndicators || []));
    }
  }

  out.scene.location = uniqJoinStrings(scenes);
  out.scene.timeOfDay = uniqJoinStrings(times);
  out.scene.environment = mergeStringList([], envs, 20);
  out.scene.visibleActivity = uniqJoinStrings(acts);
  out.scene.aiIndicators = mergeStringList([], sceneAi, 28);

  out.subject.characters = uniqJoinStrings(chars);
  out.subject.clothing = uniqJoinStrings(cloth);
  out.subject.behavior = uniqJoinStrings(beh);
  out.subject.naturalnessIssues = mergeStringList([], nat, 24);

  out.camera.movement = uniqJoinStrings(mov);
  out.camera.framing = uniqJoinStrings(fram);
  out.camera.depthOfField = uniqJoinStrings(dof);
  out.camera.motionQuality = uniqJoinStrings(mot);
  out.camera.aiIndicators = mergeStringList([], camAi, 24);

  out.lighting.lightingType = uniqJoinStrings(lt);
  out.lighting.mood = uniqJoinStrings(mood);
  out.lighting.colorStyle = uniqJoinStrings(col);
  out.lighting.inconsistencies = mergeStringList([], inc, 24);

  out.quality.visualStyle = uniqJoinStrings(vs);
  out.quality.detailLevel = uniqJoinStrings(det);
  out.quality.renderingQuality = uniqJoinStrings(ren);

  const dm = videoMeta && typeof videoMeta.durationMs === 'number' && Number.isFinite(videoMeta.durationMs);
  out.quality.duration = dm ? `${Math.round(videoMeta.durationMs)} ms (client)` : uniqJoinStrings(dur) || '';
  out.quality.aspectRatio =
    typeof videoMeta?.aspectRatio === 'string' && videoMeta.aspectRatio.trim()
      ? videoMeta.aspectRatio.trim().slice(0, 32)
      : uniqJoinStrings(ar) || '';
  out.quality.fps =
    videoMeta?.fps != null && String(videoMeta.fps).trim()
      ? String(videoMeta.fps).trim().slice(0, 24)
      : uniqJoinStrings(fps) || '';
  const frameLevelAi = frameRows.flatMap((f) => (Array.isArray(f.aiIndicators) ? f.aiIndicators : []));
  out.quality.aiIndicators = mergeStringList(mergeStringList([], qualAi, 28), frameLevelAi, 32);

  return out;
}

function tryParseVideoPredictFrameJson(text, expectedFrameIndex, expectedTimestampMs) {
  const structured = parseStructuredVideoFrameJson(text, expectedFrameIndex, expectedTimestampMs);
  if (structured) return structured;

  const obj = tryExtractJsonObjectMaybe(text);
  if (!obj || typeof obj !== 'object') return null;
  const labelRaw = typeof obj.verdict === 'string' ? obj.verdict : obj.label;
  const label = normalizeVideoPredictLabel(typeof labelRaw === 'string' ? labelRaw : '');
  let conf = Number(obj.confidence);
  if (!Number.isFinite(conf)) conf = 0.45;
  if (conf > 1.0001) conf = Math.max(0, Math.min(1, conf / 100));
  conf = Math.max(0, Math.min(1, conf));

  const reasons = Array.isArray(obj.reasons)
    ? obj.reasons.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).slice(0, 8)
    : [];
  const visualSignals = Array.isArray(obj.visualSignals)
    ? obj.visualSignals.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).slice(0, 8)
    : Array.isArray(obj.visual_signals)
      ? obj.visual_signals.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean).slice(0, 8)
      : [];

  const riskFactors = strArr(obj.riskFactors, 10);
  const authenticitySignals = strArr(obj.authenticitySignals, 10);
  const resolvedRisk = riskFactors.length ? riskFactors : reasons;
  const resolvedAuth = authenticitySignals.length ? authenticitySignals : visualSignals;

  const observations = strArr(obj.observations, 10);
  const parameterMatches = strArr(obj.parameterMatches, 10);
  const aiIndicators = strArr(obj.aiIndicators, 10);

  const scene = parseSceneSlice(obj.scene);
  const subject = parseSubjectSlice(obj.subject);
  const camera = parseCameraSlice(obj.camera);
  const lighting = parseLightingSlice(obj.lighting);
  const quality = parseQualitySlice(obj.quality);
  const paramSlice =
    scene || subject || camera || lighting || quality
      ? { scene, subject, camera, lighting, quality }
      : null;

  let fi = Number(obj.frameIndex);
  let ts = Number(obj.timestampMs ?? obj.timestamp_ms);
  if (!Number.isFinite(fi)) fi = expectedFrameIndex;
  if (!Number.isFinite(ts)) ts = expectedTimestampMs;

  return {
    frameIndex: Math.round(fi),
    timestampMs: Math.round(ts),
    label,
    confidence: conf,
    reasons,
    visualSignals,
    riskFactors: resolvedRisk,
    authenticitySignals: resolvedAuth,
    observations,
    parameterMatches,
    aiIndicators,
    paramSlice,
  };
}

function fallbackVideoPredictFrame(meta, reason) {
  return {
    frameIndex: meta.frameIndex,
    timestampMs: meta.timestampMs,
    structuredLabel: 'uncertain',
    fakeProbability: 0.5,
    realProbability: 0.5,
    label: 'inconclusive',
    confidence: 0.42,
    reasons: [reason],
    visualSignals: [],
    riskFactors: [reason],
    authenticitySignals: [],
    observations: [],
    parameterMatches: [],
    aiIndicators: [],
    paramSlice: null,
  };
}

async function fetchVideoPredictPerFrameOpenAI(v, meta) {
  const apiKey = typeof process.env.OPENAI_API_KEY === 'string' ? process.env.OPENAI_API_KEY.trim() : '';
  if (!isUsableOpenAiApiKey(apiKey)) {
    throw Object.assign(
      new Error(
        'OPENAI_API_KEY is missing or invalid. Set a key from https://platform.openai.com/api-keys in server/.env, or set OPENROUTER_API_KEY.',
      ),
      { code: 'CONFIG' },
    );
  }
  const model = resolveOpenAiVisionModelName();
  const url = v.imageBase64 ? `data:${v.mimeType};base64,${v.imageBase64}` : v.imageUrl;
  const vm = meta.videoMeta && typeof meta.videoMeta === 'object' ? meta.videoMeta : {};
  const metaLine =
    `Video metadata (may be incomplete): durationMs=${typeof vm.durationMs === 'number' ? vm.durationMs : 'unknown'}, aspectRatio=${typeof vm.aspectRatio === 'string' ? vm.aspectRatio : 'unknown'}, fps=${typeof vm.fps === 'string' || typeof vm.fps === 'number' ? String(vm.fps) : 'unknown'}.\n\n`;
  const promptText = metaLine + structuredVideoFrameUserPrompt(meta);

  const data = await openAiChatCompletion(apiKey, {
    model,
    temperature: 0,
    max_tokens: 3600,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: FORENSIC_SYSTEM },
      {
        role: 'user',
        content: [
          { type: 'text', text: promptText },
          { type: 'image_url', image_url: { url } },
        ],
      },
    ],
  });
  const content = data?.choices?.[0]?.message?.content;
  const row = tryParseVideoPredictFrameJson(content, meta.frameIndex, meta.timestampMs);
  if (!row) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[api/predict-video] Unparseable OpenAI JSON:', model, String(content).slice(0, 200));
    }
    return fallbackVideoPredictFrame(meta, 'Vision model returned non-parseable JSON for this frame.');
  }
  return row;
}

async function fetchVideoPredictPerFrameGemini(v, meta) {
  const apiKey = typeof process.env.GEMINI_API_KEY === 'string' ? process.env.GEMINI_API_KEY.trim() : '';
  if (!isUsableGeminiApiKey(apiKey)) {
    throw Object.assign(new Error('GEMINI_API_KEY is not set or looks like a placeholder'), { code: 'CONFIG' });
  }
  const modelName = (process.env.GEMINI_VISION_MODEL ?? GEMINI_VISION_MODEL_DEFAULT).trim();
  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      temperature: 0,
      maxOutputTokens: Math.min(4096, GEMINI_VISION_MAX_OUTPUT_TOKENS),
      responseMimeType: 'application/json',
    },
  });
  const vm = meta.videoMeta && typeof meta.videoMeta === 'object' ? meta.videoMeta : {};
  const metaLine =
    `Video metadata (may be incomplete): durationMs=${typeof vm.durationMs === 'number' ? vm.durationMs : 'unknown'}, aspectRatio=${typeof vm.aspectRatio === 'string' ? vm.aspectRatio : 'unknown'}, fps=${typeof vm.fps === 'string' || typeof vm.fps === 'number' ? String(vm.fps) : 'unknown'}.\n\n`;
  const promptText = metaLine + structuredVideoFrameUserPrompt(meta);
  const imageParts = await imageInlinePartsForGemini(v);
  const userParts = [{ text: promptText }, ...imageParts];

  let result;
  let lastGeminiErr;
  for (let attempt = 1; attempt <= GEMINI_QUOTA_MAX_RETRIES; attempt++) {
    try {
      result = await withGeminiTimeout(
        model.generateContent({
          contents: [{ role: 'user', parts: userParts }],
        }),
        'Gemini video-predict frame',
      );
      break;
    } catch (err) {
      lastGeminiErr = err;
      if (!isGeminiQuotaOrRateLimitError(err) || attempt === GEMINI_QUOTA_MAX_RETRIES) {
        throw toGeminiUpstreamError(err);
      }
      const hinted = parseGeminiSuggestedRetryMs(err);
      const backoff = hinted ?? Math.min(45_000, 1500 * 2 ** (attempt - 1));
      if (process.env.NODE_ENV !== 'production') {
        console.warn(`[api/predict-video] Gemini backoff ${backoff}ms (attempt ${attempt})`);
      }
      await new Promise((r) => setTimeout(r, backoff));
    }
  }
  if (!result) throw toGeminiUpstreamError(lastGeminiErr ?? new Error('Gemini failed'));

  const text = result.response.text();
  const row = tryParseVideoPredictFrameJson(text, meta.frameIndex, meta.timestampMs);
  if (!row) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[api/predict-video] Unparseable Gemini JSON:', String(text).slice(0, 200));
    }
    return fallbackVideoPredictFrame(meta, 'Vision model returned non-parseable JSON for this frame.');
  }
  return row;
}

async function fetchVideoPredictPerFrameOpenRouter(v, meta) {
  const apiKey = typeof process.env.OPENROUTER_API_KEY === 'string' ? process.env.OPENROUTER_API_KEY.trim() : '';
  if (!isUsableOpenRouterApiKey(apiKey)) {
    throw Object.assign(
      new Error(
        'OPENROUTER_API_KEY is missing or still a placeholder. Set a real key from https://openrouter.ai/keys in server/.env, or set OPENAI_API_KEY.',
      ),
      { code: 'CONFIG' },
    );
  }
  const models = (process.env.OPENROUTER_VISION_MODEL ?? DEFAULT_VISION_MODEL)
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  if (models.length === 0) models.push(DEFAULT_MODEL);
  const url = v.imageBase64 ? `data:${v.mimeType};base64,${v.imageBase64}` : v.imageUrl;

  const vm = meta.videoMeta && typeof meta.videoMeta === 'object' ? meta.videoMeta : {};
  const metaLine =
    `Video metadata (may be incomplete): durationMs=${typeof vm.durationMs === 'number' ? vm.durationMs : 'unknown'}, aspectRatio=${typeof vm.aspectRatio === 'string' ? vm.aspectRatio : 'unknown'}, fps=${typeof vm.fps === 'string' || typeof vm.fps === 'number' ? String(vm.fps) : 'unknown'}.\n\n`;
  const promptText = metaLine + structuredVideoFrameUserPrompt(meta);
  const systemText =
    'You output ONLY one JSON object per instructions. Never claim 100% accuracy. Use fakeProbability/realProbability (0–1) plus reasoning and detectedArtifacts arrays.';

  let lastErr = null;
  for (const model of models) {
    try {
      const data = await openRouterCompletion(apiKey, {
        model,
        temperature: 0,
        max_tokens: 3600,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemText },
          {
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              { type: 'image_url', image_url: { url } },
            ],
          },
        ],
      });
      const content = data?.choices?.[0]?.message?.content;
      const row = tryParseVideoPredictFrameJson(content, meta.frameIndex, meta.timestampMs);
      if (!row) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[api/predict-video] Unparseable OpenRouter JSON:', model, String(content).slice(0, 200));
        }
        return fallbackVideoPredictFrame(meta, 'Vision model returned non-parseable JSON for this frame.');
      }
      return row;
    } catch (err) {
      lastErr = err;
      console.warn('[api/predict-video] OpenRouter model failed:', model, err instanceof Error ? err.message : err);
    }
  }
  throw lastErr ?? Object.assign(new Error('No vision model available'), { code: 'UPSTREAM_HTTP' });
}

async function fetchVideoPredictPerFrameVision(v, meta) {
  if (isUsableOpenAiApiKey(process.env.OPENAI_API_KEY)) {
    return fetchVideoPredictPerFrameOpenAI(v, meta);
  }
  if (isUsableOpenRouterApiKey(process.env.OPENROUTER_API_KEY)) {
    return fetchVideoPredictPerFrameOpenRouter(v, meta);
  }
  if (isUsableGeminiApiKey(process.env.GEMINI_API_KEY)) {
    return fetchVideoPredictPerFrameGemini(v, meta);
  }
  throw Object.assign(
    new Error(
      'Set OPENAI_API_KEY (recommended) or OPENROUTER_API_KEY in server/.env for /api/predict-video (optional: GEMINI_API_KEY).',
    ),
    { code: 'CONFIG' },
  );
}

/** Legacy per-frame rows may lack structuredLabel / fakeProbability — infer for aggregation. */
function ensureFrameStructuredFields(f) {
  if (f && f.structuredLabel && typeof f.fakeProbability === 'number' && typeof f.realProbability === 'number') {
    return f;
  }
  const conf = typeof f.confidence === 'number' ? f.confidence : 0.5;
  let fakeP = 0.5;
  let realP = 0.5;
  let sl = 'uncertain';
  if (f.label === 'likely_ai_generated') {
    fakeP = Math.min(0.9, 0.52 + conf * 0.28);
    realP = 1 - fakeP;
    sl = 'ai_generated';
  } else if (f.label === 'authentic') {
    realP = Math.min(0.9, 0.52 + conf * 0.28);
    fakeP = 1 - realP;
    sl = 'real';
  } else if (f.label === 'suspicious') {
    fakeP = 0.55;
    realP = 0.45;
    sl = 'uncertain';
  } else {
    sl = 'uncertain';
  }
  return {
    ...f,
    structuredLabel: sl,
    fakeProbability: fakeP,
    realProbability: realP,
  };
}

/**
 * Multi-frame aggregation: mean fake/real probabilities, frame vote counts, 0.65 thresholds (see structuredVisionPipeline.mjs).
 */
function aggregateVideoPredictServerFrames(frameResults, videoMeta, opts = {}) {
  const normalized = frameResults.map(ensureFrameStructuredFields);
  const param = mergeParameterAnalysisFromFrames(normalized, videoMeta);
  let visionModelName = 'unknown';
  if (isUsableOpenAiApiKey(process.env.OPENAI_API_KEY)) {
    visionModelName = resolveOpenAiVisionModelName();
  } else if (isUsableGeminiApiKey(process.env.GEMINI_API_KEY)) {
    visionModelName = (process.env.GEMINI_VISION_MODEL ?? GEMINI_VISION_MODEL_DEFAULT).trim() || GEMINI_VISION_MODEL_DEFAULT;
  } else if (isUsableOpenRouterApiKey(process.env.OPENROUTER_API_KEY)) {
    visionModelName =
      String(process.env.OPENROUTER_VISION_MODEL ?? DEFAULT_VISION_MODEL).split(',')[0]?.trim() || DEFAULT_MODEL;
  }

  const agg = aggregateStructuredVideoFrames(normalized, {
    processingTimeMs: opts.processingTimeMs ?? 0,
    visionModelName,
    parameterAnalysis: param,
  });

  if (process.env.NODE_ENV !== 'production') {
    console.log('[api/predict-video] video aggregation', {
      label: agg.label,
      verdict: agg.verdict,
      fakeFrameCount: agg.fakeFrameCount,
      realFrameCount: agg.realFrameCount,
      uncertainFrameCount: agg.uncertainFrameCount,
      avgFake: agg.fakeProbability,
      avgReal: agg.realProbability,
      reasoningCount: Array.isArray(agg.reasoning) ? agg.reasoning.length : 0,
      artifactsCount: Array.isArray(agg.detectedArtifacts) ? agg.detectedArtifacts.length : 0,
      recommendationPresent: Boolean(typeof agg.recommendation === 'string' && agg.recommendation.trim()),
      displayLabel: agg.displayLabel,
    });
  }

  return agg;
}

/** Optional client-side hybrid CV summary (Expo preprocessor). */
function sanitizeClientForensicSummary(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw;
  const clamp01 = (x, fb) => {
    let n = Number(x);
    if (!Number.isFinite(n)) return fb;
    if (n > 1.0001) n = Math.max(0, Math.min(1, n / 100));
    return Math.max(0, Math.min(1, n));
  };
  const lim = Array.isArray(o.limitations)
    ? o.limitations
        .filter((x) => typeof x === 'string')
        .map((x) => x.trim().slice(0, 240))
        .filter(Boolean)
        .slice(0, 10)
    : [];
  return {
    v: 1,
    framesAnalyzed: Math.max(0, Math.min(16, Math.round(Number(o.framesAnalyzed)) || 0)),
    temporalCoherence01: clamp01(o.temporalCoherence01, 0.5),
    opticalFlowMagMean: Math.max(0, Math.min(12, Number.isFinite(Number(o.opticalFlowMagMean)) ? Number(o.opticalFlowMagMean) : 0)),
    opticalFlowMagStd: Math.max(0, Math.min(12, Number.isFinite(Number(o.opticalFlowMagStd)) ? Number(o.opticalFlowMagStd) : 0)),
    centralStability01: clamp01(o.centralStability01, 0.5),
    edgeStability01: clamp01(o.edgeStability01, 0.5),
    laplacianNoise01: clamp01(o.laplacianNoise01, 0.5),
    compressionHistogram01: clamp01(o.compressionHistogram01, 0.5),
    pairSimilarity01: clamp01(o.pairSimilarity01, 0.5),
    verticalBandJitterRisk01: clamp01(o.verticalBandJitterRisk01, 0.5),
    limitations: lim,
  };
}

function validatePredictVideoBody(body) {
  const videoIdRaw = typeof body?.videoId === 'string' ? body.videoId.trim().slice(0, 80) : '';
  const videoId = videoIdRaw || null;
  const frames = body?.frames;
  if (!Array.isArray(frames) || frames.length === 0) {
    return { error: 'Request body must include a non-empty "frames" array.', status: 400 };
  }
  if (frames.length > PREDICT_VIDEO_MAX_FRAMES) {
    return { error: `Too many frames (max ${PREDICT_VIDEO_MAX_FRAMES}).`, status: 400 };
  }
  const out = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const bi = Number(f?.frameIndex);
    const ts = Number(f?.timestampMs);
    const imageBase64 = typeof f?.imageBase64 === 'string' ? f.imageBase64.trim() : '';
    const mimeType = typeof f?.mimeType === 'string' ? f.mimeType.trim() : 'image/jpeg';
    if (!Number.isInteger(bi) || bi < 0) {
      return { error: `frames[${i}].frameIndex must be a non-negative integer.`, status: 400 };
    }
    if (!Number.isFinite(ts) || ts < 0) {
      return { error: `frames[${i}].timestampMs must be a non-negative number.`, status: 400 };
    }
    if (!imageBase64) {
      return { error: `frames[${i}].imageBase64 is required.`, status: 400 };
    }
    if (imageBase64.length > PREDICT_VIDEO_MAX_B64_CHARS_PER_FRAME) {
      return { error: `frames[${i}] image payload is too large.`, status: 413 };
    }
    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(mimeType)) {
      return { error: `frames[${i}].mimeType must be image/jpeg, image/png, or image/webp.`, status: 400 };
    }
    out.push({ frameIndex: bi, timestampMs: Math.round(ts), imageBase64, mimeType });
  }
  let videoMetadata = null;
  const vmRaw = body?.videoMetadata ?? body?.metadata;
  const vm = vmRaw && typeof vmRaw === 'object' && !Array.isArray(vmRaw) ? vmRaw : null;
  if (vm) {
    const durationMs = Number(vm.durationMs);
    const aspectRatio = typeof vm.aspectRatio === 'string' ? vm.aspectRatio.trim().slice(0, 32) : '';
    const fpsRaw = vm.fps;
    const fps = fpsRaw != null && fpsRaw !== '' ? String(fpsRaw).trim().slice(0, 24) : '';
    videoMetadata = {};
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      videoMetadata.durationMs = Math.round(durationMs);
    }
    if (aspectRatio) videoMetadata.aspectRatio = aspectRatio;
    if (fps) videoMetadata.fps = fps;
    if (Object.keys(videoMetadata).length === 0) videoMetadata = null;
  }
  const clientForensicSummary = sanitizeClientForensicSummary(body?.clientForensicSummary);
  return { frames: out, videoId, videoMetadata, clientForensicSummary };
}

async function runPredictVideoPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const idx = next++;
      const it = items[idx];
      results[idx] = await fn(it, idx);
    }
  }
  const n = Math.min(Math.max(1, concurrency), Math.max(1, items.length));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return results;
}

/** --- Authentic video verification (/api/verify-video-authenticity) --- */
const AUTH_VERIFY_MIN_FRAMES = 2;
const AUTH_VERIFY_FRAME_CONCURRENCY = PREDICT_VIDEO_FRAME_CONCURRENCY;

function authBool(v) {
  if (v === true) return true;
  if (v === false) return false;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true' || s === 'yes') return true;
    if (s === 'false' || s === 'no') return false;
  }
  return false;
}

function authScore01(v) {
  let x = Number(v);
  if (!Number.isFinite(x)) return 0.5;
  if (x > 1.0001) x = Math.max(0, Math.min(1, x / 100));
  return Math.max(0, Math.min(1, x));
}

function authStrArr(v, max = 12) {
  return strArr(v, max);
}

function pickAuthNested(root, key) {
  if (!root || typeof root !== 'object') return null;
  const direct = root[key];
  if (direct && typeof direct === 'object') return direct;
  const nest = root.authenticityAnalysis;
  if (nest && typeof nest === 'object' && nest[key] && typeof nest[key] === 'object') return nest[key];
  return null;
}

function emptyMotionConsistencyAuth() {
  return {
    cameraShakeNatural: false,
    movementRealism: 0.5,
    temporalConsistency: 0.5,
    motionBlurNatural: false,
    morphingDetected: false,
    observations: [],
  };
}

function emptyFacialAuth() {
  return {
    facialGeometryStable: false,
    blinkingNatural: false,
    eyeDirectionConsistent: false,
    lipSyncNatural: false,
    facialWarpingDetected: false,
    observations: [],
  };
}

function emptyObjectStabilityAuth() {
  return {
    geometryStable: false,
    backgroundStable: false,
    handConsistency: 0.5,
    clothingPhysicsNatural: false,
    objectPersistenceStable: false,
    observations: [],
  };
}

function emptyLightingAuth() {
  return {
    lightingConsistent: false,
    shadowsPhysicallyCorrect: false,
    reflectionsStable: false,
    exposureTransitionsNatural: false,
    illuminationFlickerDetected: false,
    observations: [],
  };
}

function emptyOpticalAuth() {
  return {
    depthOfFieldNatural: false,
    autofocusNatural: false,
    sensorNoisePresent: false,
    compressionLooksAuthentic: false,
    rollingShutterPresent: false,
    observations: [],
  };
}

function emptyTextureAuth() {
  return {
    skinTextureStable: false,
    hairDetailStable: false,
    detailPreserved: false,
    oversmoothingDetected: false,
    edgeSharpnessNatural: false,
    observations: [],
  };
}

function emptyTemporalAuth() {
  return {
    objectMorphingDetected: false,
    identityDriftDetected: false,
    geometryInconsistencyDetected: false,
    hallucinationDetected: false,
    temporalGhostingDetected: false,
    observations: [],
  };
}

function emptyEnvPhysicsAuth() {
  return {
    walkingPhysicsNatural: false,
    inertiaRealistic: false,
    crowdBehaviorNatural: false,
    movementTimingPlausible: false,
    observations: [],
  };
}

function emptyMetadataIndicatorsAuth() {
  return {
    metadataAvailable: false,
    suspiciousMetadata: false,
    editingSoftwareDetected: false,
    encoderLooksAuthentic: false,
    observations: [],
  };
}

function parseMotionAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyMotionConsistencyAuth();
  out.cameraShakeNatural = authBool(src.cameraShakeNatural);
  out.movementRealism = authScore01(src.movementRealism);
  out.temporalConsistency = authScore01(src.temporalConsistency);
  out.motionBlurNatural = authBool(src.motionBlurNatural);
  out.morphingDetected = authBool(src.morphingDetected);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function parseFacialAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyFacialAuth();
  out.facialGeometryStable = authBool(src.facialGeometryStable);
  out.blinkingNatural = authBool(src.blinkingNatural);
  out.eyeDirectionConsistent = authBool(src.eyeDirectionConsistent);
  out.lipSyncNatural = authBool(src.lipSyncNatural);
  out.facialWarpingDetected = authBool(src.facialWarpingDetected);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function parseObjectStabilityAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyObjectStabilityAuth();
  out.geometryStable = authBool(src.geometryStable);
  out.backgroundStable = authBool(src.backgroundStable);
  out.handConsistency = authScore01(src.handConsistency);
  out.clothingPhysicsNatural = authBool(src.clothingPhysicsNatural);
  out.objectPersistenceStable = authBool(src.objectPersistenceStable);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function parseLightingAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyLightingAuth();
  out.lightingConsistent = authBool(src.lightingConsistent);
  out.shadowsPhysicallyCorrect = authBool(src.shadowsPhysicallyCorrect);
  out.reflectionsStable = authBool(src.reflectionsStable);
  out.exposureTransitionsNatural = authBool(src.exposureTransitionsNatural);
  out.illuminationFlickerDetected = authBool(src.illuminationFlickerDetected);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function parseOpticalAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyOpticalAuth();
  out.depthOfFieldNatural = authBool(src.depthOfFieldNatural);
  out.autofocusNatural = authBool(src.autofocusNatural);
  out.sensorNoisePresent = authBool(src.sensorNoisePresent);
  out.compressionLooksAuthentic = authBool(src.compressionLooksAuthentic);
  out.rollingShutterPresent = authBool(src.rollingShutterPresent);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function parseTextureAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyTextureAuth();
  out.skinTextureStable = authBool(src.skinTextureStable);
  out.hairDetailStable = authBool(src.hairDetailStable);
  out.detailPreserved = authBool(src.detailPreserved);
  out.oversmoothingDetected = authBool(src.oversmoothingDetected);
  out.edgeSharpnessNatural = authBool(src.edgeSharpnessNatural);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function parseTemporalAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyTemporalAuth();
  out.objectMorphingDetected = authBool(src.objectMorphingDetected);
  out.identityDriftDetected = authBool(src.identityDriftDetected);
  out.geometryInconsistencyDetected = authBool(src.geometryInconsistencyDetected);
  out.hallucinationDetected = authBool(src.hallucinationDetected);
  out.temporalGhostingDetected = authBool(src.temporalGhostingDetected);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function parseEnvPhysicsAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyEnvPhysicsAuth();
  out.walkingPhysicsNatural = authBool(src.walkingPhysicsNatural);
  out.inertiaRealistic = authBool(src.inertiaRealistic);
  out.crowdBehaviorNatural = authBool(src.crowdBehaviorNatural);
  out.movementTimingPlausible = authBool(src.movementTimingPlausible);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function parseMetadataIndicatorsAuthSlice(o) {
  const src = o && typeof o === 'object' ? o : {};
  const out = emptyMetadataIndicatorsAuth();
  out.metadataAvailable = authBool(src.metadataAvailable);
  out.suspiciousMetadata = authBool(src.suspiciousMetadata);
  out.editingSoftwareDetected = authBool(src.editingSoftwareDetected);
  out.encoderLooksAuthentic = authBool(src.encoderLooksAuthentic);
  out.observations = authStrArr(src.observations, 10);
  return out;
}

function buildAuthenticityPerFramePrompt(meta) {
  const vm = meta.videoMeta && typeof meta.videoMeta === 'object' ? meta.videoMeta : {};
  const metaLine =
    `Video metadata (may be incomplete): durationMs=${typeof vm.durationMs === 'number' ? vm.durationMs : 'unknown'}, aspectRatio=${typeof vm.aspectRatio === 'string' ? vm.aspectRatio : 'unknown'}, fps=${typeof vm.fps === 'string' || typeof vm.fps === 'number' ? String(vm.fps) : 'unknown'}.\n`;
  return (
    `You assist with probabilistic forensic-style screening: does this STILL resemble a conventional real-world camera/video recording?\n` +
    `This is ONE sampled frame at timestampMs=${meta.timestampMs} (frameIndex=${meta.frameIndex}). Other frames were sampled along the timeline but are not shown — do not claim you compared motion across time; stay conservative.\n` +
    `Never output the words "100% authentic", "real", "genuine", "definitely fake", or absolute legal proof. Use booleans and 0–1 scores conservatively; use "unknown" style false + middling scores when unsure.\n` +
    `Low resolution, heavy compression, filters, and re-encoding can mimic synthetic defects — note that in observations when relevant.\n\n` +
    metaLine +
    `Return ONLY valid JSON (no markdown) with keys:\n` +
    `"frameIndex" (number, must be ${meta.frameIndex}),\n` +
    `"timestampMs" (number, must be ${meta.timestampMs}),\n` +
    `"authenticitySupportScore" (number 0–1; higher if this still looks like ordinary camera capture),\n` +
    `"motionConsistency" (object): cameraShakeNatural (boolean), movementRealism (0–1), temporalConsistency (0–1), motionBlurNatural (boolean), morphingDetected (boolean), observations (string[] max 8),\n` +
    `"facialAnalysis" (object): facialGeometryStable, blinkingNatural, eyeDirectionConsistent, lipSyncNatural, facialWarpingDetected, observations (string[] max 8),\n` +
    `"objectStability" (object): geometryStable, backgroundStable, handConsistency (0–1), clothingPhysicsNatural, objectPersistenceStable, observations (string[] max 8),\n` +
    `"lightingAndShadows" (object): lightingConsistent, shadowsPhysicallyCorrect, reflectionsStable, exposureTransitionsNatural, illuminationFlickerDetected, observations (string[] max 8),\n` +
    `"opticalCharacteristics" (object): depthOfFieldNatural, autofocusNatural, sensorNoisePresent, compressionLooksAuthentic, rollingShutterPresent, observations (string[] max 8),\n` +
    `"textureAndDetail" (object): skinTextureStable, hairDetailStable, detailPreserved, oversmoothingDetected, edgeSharpnessNatural, observations (string[] max 8),\n` +
    `"temporalArtifacts" (object): objectMorphingDetected, identityDriftDetected, geometryInconsistencyDetected, hallucinationDetected, temporalGhostingDetected, observations (string[] max 8),\n` +
    `"environmentalPhysics" (object): walkingPhysicsNatural, inertiaRealistic, crowdBehaviorNatural, movementTimingPlausible, observations (string[] max 8),\n` +
    `"metadataIndicators" (object): metadataAvailable, suspiciousMetadata, editingSoftwareDetected, encoderLooksAuthentic, observations (string[] max 8).\n` +
    `Tripod/stabilized shots may lack visible handshake — set cameraShakeNatural false but keep movementRealism moderate if still plausible.\n`
  );
}

function tryParseAuthenticityFrameJson(text, expectedFrameIndex, expectedTimestampMs) {
  const obj = tryExtractJsonObjectMaybe(text);
  if (!obj || typeof obj !== 'object') return null;
  let fi = Number(obj.frameIndex);
  let ts = Number(obj.timestampMs ?? obj.timestamp_ms);
  if (!Number.isFinite(fi)) fi = expectedFrameIndex;
  if (!Number.isFinite(ts)) ts = expectedTimestampMs;
  const authenticitySupportScore = authScore01(obj.authenticitySupportScore ?? obj.authenticity_support_score);
  return {
    frameIndex: Math.round(fi),
    timestampMs: Math.round(ts),
    authenticitySupportScore,
    motionConsistency: parseMotionAuthSlice(pickAuthNested(obj, 'motionConsistency')),
    facialAnalysis: parseFacialAuthSlice(pickAuthNested(obj, 'facialAnalysis')),
    objectStability: parseObjectStabilityAuthSlice(pickAuthNested(obj, 'objectStability')),
    lightingAndShadows: parseLightingAuthSlice(pickAuthNested(obj, 'lightingAndShadows')),
    opticalCharacteristics: parseOpticalAuthSlice(pickAuthNested(obj, 'opticalCharacteristics')),
    textureAndDetail: parseTextureAuthSlice(pickAuthNested(obj, 'textureAndDetail')),
    temporalArtifacts: parseTemporalAuthSlice(pickAuthNested(obj, 'temporalArtifacts')),
    environmentalPhysics: parseEnvPhysicsAuthSlice(pickAuthNested(obj, 'environmentalPhysics')),
    metadataIndicators: parseMetadataIndicatorsAuthSlice(pickAuthNested(obj, 'metadataIndicators')),
  };
}

function fallbackAuthenticityFrame(meta, reason) {
  const row = tryParseAuthenticityFrameJson('{}', meta.frameIndex, meta.timestampMs);
  row.authenticitySupportScore = 0.42;
  row.motionConsistency.observations = mergeStringList(row.motionConsistency.observations, [reason], 8);
  return row;
}

async function fetchAuthenticityPerFrameOpenAI(v, meta) {
  const apiKey = typeof process.env.OPENAI_API_KEY === 'string' ? process.env.OPENAI_API_KEY.trim() : '';
  if (!isUsableOpenAiApiKey(apiKey)) {
    throw Object.assign(
      new Error(
        'OPENAI_API_KEY is missing or invalid. Set a key from https://platform.openai.com/api-keys in server/.env, or set OPENROUTER_API_KEY.',
      ),
      { code: 'CONFIG' },
    );
  }
  const model =
    (process.env.OPENAI_VISION_MODEL ?? OPENAI_VISION_MODEL_DEFAULT).trim() || OPENAI_VISION_MODEL_DEFAULT;
  const url = v.imageBase64 ? `data:${v.mimeType};base64,${v.imageBase64}` : v.imageUrl;
  const promptText = buildAuthenticityPerFramePrompt(meta);
  const systemText =
    'You output ONLY valid JSON for authentic-camera screening. Never claim 100% authenticity or that media is "real". Prefer conservative scores when unsure.';

  const data = await openAiChatCompletion(apiKey, {
    model,
    temperature: 0,
    max_tokens: 4200,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemText },
      {
        role: 'user',
        content: [
          { type: 'text', text: promptText },
          { type: 'image_url', image_url: { url } },
        ],
      },
    ],
  });
  const content = data?.choices?.[0]?.message?.content;
  const row = tryParseAuthenticityFrameJson(content, meta.frameIndex, meta.timestampMs);
  if (!row) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn(
        '[api/verify-video-authenticity] Unparseable OpenAI JSON:',
        model,
        String(content).slice(0, 200),
      );
    }
    return fallbackAuthenticityFrame(meta, 'Vision model returned non-parseable JSON for this frame.');
  }
  return row;
}

async function fetchAuthenticityPerFrameGemini(v, meta) {
  const apiKey = typeof process.env.GEMINI_API_KEY === 'string' ? process.env.GEMINI_API_KEY.trim() : '';
  if (!isUsableGeminiApiKey(apiKey)) {
    throw Object.assign(new Error('GEMINI_API_KEY is not set or looks like a placeholder'), { code: 'CONFIG' });
  }
  const modelName = (process.env.GEMINI_VISION_MODEL ?? GEMINI_VISION_MODEL_DEFAULT).trim();
  const { GoogleGenerativeAI } = await import('@google/generative-ai');
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      temperature: 0,
      maxOutputTokens: Math.min(4096, GEMINI_VISION_MAX_OUTPUT_TOKENS),
      responseMimeType: 'application/json',
    },
  });
  const promptText = buildAuthenticityPerFramePrompt(meta);
  const imageParts = await imageInlinePartsForGemini(v);
  const userParts = [{ text: promptText }, ...imageParts];

  let result;
  let lastGeminiErr;
  for (let attempt = 1; attempt <= GEMINI_QUOTA_MAX_RETRIES; attempt++) {
    try {
      result = await withGeminiTimeout(
        model.generateContent({
          contents: [{ role: 'user', parts: userParts }],
        }),
        'Gemini verify-video-authenticity frame',
      );
      break;
    } catch (err) {
      lastGeminiErr = err;
      if (!isGeminiQuotaOrRateLimitError(err) || attempt === GEMINI_QUOTA_MAX_RETRIES) {
        throw toGeminiUpstreamError(err);
      }
      const hinted = parseGeminiSuggestedRetryMs(err);
      const backoff = hinted ?? Math.min(45_000, 1500 * 2 ** (attempt - 1));
      if (process.env.NODE_ENV !== 'production') {
        console.warn(`[api/verify-video-authenticity] Gemini backoff ${backoff}ms (attempt ${attempt})`);
      }
      await new Promise((r) => setTimeout(r, backoff));
    }
  }
  if (!result) throw toGeminiUpstreamError(lastGeminiErr ?? new Error('Gemini failed'));

  const text = result.response.text();
  const row = tryParseAuthenticityFrameJson(text, meta.frameIndex, meta.timestampMs);
  if (!row) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[api/verify-video-authenticity] Unparseable Gemini JSON:', String(text).slice(0, 200));
    }
    return fallbackAuthenticityFrame(meta, 'Vision model returned non-parseable JSON for this frame.');
  }
  return row;
}

async function fetchAuthenticityPerFrameOpenRouter(v, meta) {
  const apiKey = typeof process.env.OPENROUTER_API_KEY === 'string' ? process.env.OPENROUTER_API_KEY.trim() : '';
  if (!isUsableOpenRouterApiKey(apiKey)) {
    throw Object.assign(
      new Error(
        'OPENROUTER_API_KEY is missing or still a placeholder. Set a real key from https://openrouter.ai/keys in server/.env, or set OPENAI_API_KEY.',
      ),
      { code: 'CONFIG' },
    );
  }
  const models = (process.env.OPENROUTER_VISION_MODEL ?? DEFAULT_VISION_MODEL)
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  if (models.length === 0) models.push(DEFAULT_MODEL);
  const url = v.imageBase64 ? `data:${v.mimeType};base64,${v.imageBase64}` : v.imageUrl;

  const promptText = buildAuthenticityPerFramePrompt(meta);
  const systemText =
    'You output ONLY valid JSON for authentic-camera screening. Never claim 100% authenticity or that media is "real". Prefer conservative scores when unsure.';

  let lastErr = null;
  for (const model of models) {
    try {
      const data = await openRouterCompletion(apiKey, {
        model,
        temperature: 0,
        max_tokens: 4200,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemText },
          {
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              { type: 'image_url', image_url: { url } },
            ],
          },
        ],
      });
      const content = data?.choices?.[0]?.message?.content;
      const row = tryParseAuthenticityFrameJson(content, meta.frameIndex, meta.timestampMs);
      if (!row) {
        if (process.env.NODE_ENV !== 'production') {
          console.warn(
            '[api/verify-video-authenticity] Unparseable OpenRouter JSON:',
            model,
            String(content).slice(0, 200),
          );
        }
        return fallbackAuthenticityFrame(meta, 'Vision model returned non-parseable JSON for this frame.');
      }
      return row;
    } catch (err) {
      lastErr = err;
      console.warn(
        '[api/verify-video-authenticity] OpenRouter model failed:',
        model,
        err instanceof Error ? err.message : err,
      );
    }
  }
  throw lastErr ?? Object.assign(new Error('No vision model available'), { code: 'UPSTREAM_HTTP' });
}

async function fetchAuthenticityPerFrameVision(v, meta) {
  if (isUsableOpenAiApiKey(process.env.OPENAI_API_KEY)) {
    return fetchAuthenticityPerFrameOpenAI(v, meta);
  }
  if (isUsableOpenRouterApiKey(process.env.OPENROUTER_API_KEY)) {
    return fetchAuthenticityPerFrameOpenRouter(v, meta);
  }
  if (isUsableGeminiApiKey(process.env.GEMINI_API_KEY)) {
    return fetchAuthenticityPerFrameGemini(v, meta);
  }
  throw Object.assign(
    new Error(
      'Set OPENAI_API_KEY (recommended) or OPENROUTER_API_KEY in server/.env for /api/verify-video-authenticity (optional: GEMINI_API_KEY).',
    ),
    { code: 'CONFIG' },
  );
}

function fracTrue(parts, key) {
  if (!parts.length) return 0;
  let t = 0;
  for (const p of parts) {
    if (p && p[key] === true) t++;
  }
  return t / parts.length;
}

function mergePosBool(parts, key, threshold = 0.45) {
  return fracTrue(parts, key) >= threshold;
}

function mergePosBoolOptional(parts, key) {
  return fracTrue(parts, key) >= 0.35;
}

function mergeCameraShakeNatural(parts) {
  const motions = parts.map((p) => p?.motionConsistency).filter(Boolean);
  if (!motions.length) return false;
  const f = fracTrue(motions, 'cameraShakeNatural');
  if (f >= 0.45) return true;
  if (f === 0) {
    let s = 0;
    let c = 0;
    for (const m of motions) {
      const v = Number(m.movementRealism);
      if (Number.isFinite(v)) {
        s += v;
        c++;
      }
    }
    const avgM = c ? s / c : 0.5;
    return avgM >= 0.52;
  }
  return false;
}

function mergeMotionConsistencyFromFrames(rows) {
  const parts = rows.map((r) => r.motionConsistency).filter(Boolean);
  const out = emptyMotionConsistencyAuth();
  if (!parts.length) return out;
  out.cameraShakeNatural = mergeCameraShakeNatural(rows);
  out.movementRealism = mergeAvgNumeric(parts, 'movementRealism');
  out.temporalConsistency = mergeAvgNumeric(parts, 'temporalConsistency');
  out.motionBlurNatural = mergePosBool(parts, 'motionBlurNatural', 0.45);
  out.morphingDetected = mergeAnyTrue(parts, 'morphingDetected');
  for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 20);
  return out;
}

function mergeAvgNumeric(parts, key) {
  let s = 0;
  let c = 0;
  for (const p of parts) {
    const v = Number(p[key]);
    if (Number.isFinite(v)) {
      s += v;
      c++;
    }
  }
  if (!c) return 0.5;
  return Math.max(0, Math.min(1, s / c));
}

function mergeAnyTrue(parts, key) {
  for (const p of parts) {
    if (p && p[key] === true) return true;
  }
  return false;
}

function mergeFacialFromFrames(rows) {
  const parts = rows.map((r) => r.facialAnalysis).filter(Boolean);
  const out = emptyFacialAuth();
  if (!parts.length) return out;
  out.facialGeometryStable = mergePosBool(parts, 'facialGeometryStable', 0.45);
  out.blinkingNatural = mergePosBool(parts, 'blinkingNatural', 0.45);
  out.eyeDirectionConsistent = mergePosBool(parts, 'eyeDirectionConsistent', 0.45);
  out.lipSyncNatural = mergePosBool(parts, 'lipSyncNatural', 0.45);
  out.facialWarpingDetected = mergeAnyTrue(parts, 'facialWarpingDetected');
  for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 20);
  return out;
}

function mergeObjectStabilityFromFrames(rows) {
  const parts = rows.map((r) => r.objectStability).filter(Boolean);
  const out = emptyObjectStabilityAuth();
  if (!parts.length) return out;
  out.geometryStable = mergePosBool(parts, 'geometryStable', 0.45);
  out.backgroundStable = mergePosBool(parts, 'backgroundStable', 0.45);
  out.handConsistency = mergeAvgNumeric(parts, 'handConsistency');
  out.clothingPhysicsNatural = mergePosBool(parts, 'clothingPhysicsNatural', 0.45);
  out.objectPersistenceStable = mergePosBool(parts, 'objectPersistenceStable', 0.45);
  for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 20);
  return out;
}

function mergeLightingFromFrames(rows) {
  const parts = rows.map((r) => r.lightingAndShadows).filter(Boolean);
  const out = emptyLightingAuth();
  if (!parts.length) return out;
  out.lightingConsistent = mergePosBool(parts, 'lightingConsistent', 0.45);
  out.shadowsPhysicallyCorrect = mergePosBool(parts, 'shadowsPhysicallyCorrect', 0.45);
  out.reflectionsStable = mergePosBool(parts, 'reflectionsStable', 0.45);
  out.exposureTransitionsNatural = mergePosBool(parts, 'exposureTransitionsNatural', 0.45);
  out.illuminationFlickerDetected = mergeAnyTrue(parts, 'illuminationFlickerDetected');
  for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 20);
  return out;
}

function mergeOpticalFromFrames(rows) {
  const parts = rows.map((r) => r.opticalCharacteristics).filter(Boolean);
  const out = emptyOpticalAuth();
  if (!parts.length) return out;
  out.depthOfFieldNatural = mergePosBool(parts, 'depthOfFieldNatural', 0.45);
  out.autofocusNatural = mergePosBool(parts, 'autofocusNatural', 0.45);
  out.sensorNoisePresent = mergePosBoolOptional(parts, 'sensorNoisePresent');
  out.compressionLooksAuthentic = mergePosBool(parts, 'compressionLooksAuthentic', 0.45);
  out.rollingShutterPresent = mergePosBoolOptional(parts, 'rollingShutterPresent');
  for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 20);
  return out;
}

function mergeTextureFromFrames(rows) {
  const parts = rows.map((r) => r.textureAndDetail).filter(Boolean);
  const out = emptyTextureAuth();
  if (!parts.length) return out;
  out.skinTextureStable = mergePosBool(parts, 'skinTextureStable', 0.45);
  out.hairDetailStable = mergePosBool(parts, 'hairDetailStable', 0.45);
  out.detailPreserved = mergePosBool(parts, 'detailPreserved', 0.45);
  out.oversmoothingDetected = mergeAnyTrue(parts, 'oversmoothingDetected');
  out.edgeSharpnessNatural = mergePosBool(parts, 'edgeSharpnessNatural', 0.45);
  for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 20);
  return out;
}

function mergeTemporalFromFrames(rows) {
  const parts = rows.map((r) => r.temporalArtifacts).filter(Boolean);
  const out = emptyTemporalAuth();
  if (!parts.length) return out;
  out.objectMorphingDetected = mergeAnyTrue(parts, 'objectMorphingDetected');
  out.identityDriftDetected = mergeAnyTrue(parts, 'identityDriftDetected');
  out.geometryInconsistencyDetected = mergeAnyTrue(parts, 'geometryInconsistencyDetected');
  out.hallucinationDetected = mergeAnyTrue(parts, 'hallucinationDetected');
  out.temporalGhostingDetected = mergeAnyTrue(parts, 'temporalGhostingDetected');
  for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 20);
  return out;
}

function mergeEnvPhysicsFromFrames(rows) {
  const parts = rows.map((r) => r.environmentalPhysics).filter(Boolean);
  const out = emptyEnvPhysicsAuth();
  if (!parts.length) return out;
  out.walkingPhysicsNatural = mergePosBool(parts, 'walkingPhysicsNatural', 0.45);
  out.inertiaRealistic = mergePosBool(parts, 'inertiaRealistic', 0.45);
  out.crowdBehaviorNatural = mergePosBool(parts, 'crowdBehaviorNatural', 0.45);
  out.movementTimingPlausible = mergePosBool(parts, 'movementTimingPlausible', 0.45);
  for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 20);
  return out;
}

function mergeMetadataFromFrames(rows, videoMeta) {
  const parts = rows.map((r) => r.metadataIndicators).filter(Boolean);
  const out = emptyMetadataIndicatorsAuth();
  const hasClientMeta =
    videoMeta &&
    typeof videoMeta === 'object' &&
    (Number.isFinite(videoMeta.durationMs) ||
      (typeof videoMeta.aspectRatio === 'string' && videoMeta.aspectRatio.trim()) ||
      (videoMeta.fps != null && String(videoMeta.fps).trim()));
  if (parts.length) {
    out.metadataAvailable = mergeAnyTrue(parts, 'metadataAvailable') || !!hasClientMeta;
    out.suspiciousMetadata = mergeAnyTrue(parts, 'suspiciousMetadata');
    out.editingSoftwareDetected = mergeAnyTrue(parts, 'editingSoftwareDetected');
    out.encoderLooksAuthentic = mergePosBool(parts, 'encoderLooksAuthentic', 0.45);
    for (const p of parts) out.observations = mergeStringList(out.observations, p.observations || [], 16);
  } else {
    out.metadataAvailable = !!hasClientMeta;
  }
  if (hasClientMeta && !out.metadataAvailable) out.metadataAvailable = true;
  return out;
}

function countRiskFlagsMerged(a) {
  let c = 0;
  if (a.motionConsistency.morphingDetected) c++;
  if (a.facialAnalysis.facialWarpingDetected) c++;
  if (a.lightingAndShadows.illuminationFlickerDetected) c++;
  if (a.textureAndDetail.oversmoothingDetected) c++;
  if (a.temporalArtifacts.objectMorphingDetected) c++;
  if (a.temporalArtifacts.identityDriftDetected) c++;
  if (a.temporalArtifacts.geometryInconsistencyDetected) c++;
  if (a.temporalArtifacts.hallucinationDetected) c++;
  if (a.temporalArtifacts.temporalGhostingDetected) c++;
  if (a.metadataIndicators.suspiciousMetadata) c++;
  if (a.metadataIndicators.editingSoftwareDetected) c++;
  return c;
}

function buildPositiveAuthenticitySignals(a) {
  const s = [];
  if (a.motionConsistency.cameraShakeNatural || a.motionConsistency.movementRealism >= 0.58) {
    s.push('Motion cues broadly resemble handheld or natural movement (conservative estimate).');
  }
  if (a.motionConsistency.motionBlurNatural) s.push('Motion blur looks plausible for a real shutter/exposure stack.');
  if (a.lightingAndShadows.lightingConsistent && !a.lightingAndShadows.illuminationFlickerDetected) {
    s.push('Lighting and illumination stability look broadly coherent on sampled stills.');
  }
  if (a.opticalCharacteristics.compressionLooksAuthentic || a.opticalCharacteristics.sensorNoisePresent) {
    s.push('Noise / compression texture resembles typical phone/camera encodes (not measured ground truth).');
  }
  if (a.textureAndDetail.detailPreserved && !a.textureAndDetail.oversmoothingDetected) {
    s.push('Fine detail and edges do not read as heavily over-smoothed on sampled frames.');
  }
  if (a.objectStability.geometryStable && a.objectStability.backgroundStable) {
    s.push('Geometry and background read stable on sampled frames (still-frame limited).');
  }
  return s.slice(0, 14);
}

function buildRiskFactorsMerged(a, frameRows) {
  const r = [];
  if (a.motionConsistency.morphingDetected) r.push('Possible frame / motion morphing cues reported on at least one sample.');
  if (a.facialAnalysis.facialWarpingDetected) r.push('Possible facial warping / instability cues on a sampled frame.');
  if (a.temporalArtifacts.objectMorphingDetected || a.temporalArtifacts.temporalGhostingDetected) {
    r.push('Temporal artifact flags were raised (single-frame inference — not proof of video-wide defects).');
  }
  if (a.textureAndDetail.oversmoothingDetected) r.push('Over-smoothed texture / plastic skin cues on at least one sample.');
  if (a.metadataIndicators.editingSoftwareDetected) r.push('Metadata / encoder hints suggest post-production tooling (not proof of synthesis).');
  for (const f of frameRows) {
    if (typeof f.authenticitySupportScore === 'number' && f.authenticitySupportScore < 0.38) {
      r.push(`Low authenticity-support at ${(f.timestampMs / 1000).toFixed(1)}s (sample).`);
      break;
    }
  }
  return mergeStringList([], r, 16);
}

function aggregateAuthenticityVerificationServer(frameRows, videoMeta) {
  const n = frameRows.length;
  const limitations = [
    'This module estimates whether sampled stills resemble conventional camera capture; it is not proof of authenticity.',
    'Only sparse still frames were analyzed — temporal-only cues may be missed or misread.',
    'Heavy compression, filters, stabilization, and platform re-encoding can mimic synthetic defects.',
    'Never interpret a high score as "100% authentic" or legal certification.',
  ];
  if (n < 4) limitations.push('Few frames were analyzed; widen uncertainty and prefer "inconclusive" readings.');

  const authenticityAnalysis = {
    motionConsistency: mergeMotionConsistencyFromFrames(frameRows),
    facialAnalysis: mergeFacialFromFrames(frameRows),
    objectStability: mergeObjectStabilityFromFrames(frameRows),
    lightingAndShadows: mergeLightingFromFrames(frameRows),
    opticalCharacteristics: mergeOpticalFromFrames(frameRows),
    textureAndDetail: mergeTextureFromFrames(frameRows),
    temporalArtifacts: mergeTemporalFromFrames(frameRows),
    environmentalPhysics: mergeEnvPhysicsFromFrames(frameRows),
    metadataIndicators: mergeMetadataFromFrames(frameRows, videoMeta || {}),
  };

  let supportSum = 0;
  let supportC = 0;
  for (const f of frameRows) {
    const v = Number(f.authenticitySupportScore);
    if (Number.isFinite(v)) {
      supportSum += v;
      supportC++;
    }
  }
  const supportMean = supportC ? supportSum / supportC : 0.48;
  const riskCount = countRiskFlagsMerged(authenticityAnalysis);

  let verdict = 'inconclusive';
  if (riskCount >= 4 || authenticityAnalysis.temporalArtifacts.hallucinationDetected) {
    verdict = 'suspicious';
  } else if (riskCount >= 2 && supportMean < 0.55) {
    verdict = 'suspicious';
  } else if (riskCount >= 1 && supportMean < 0.42) {
    verdict = 'suspicious';
  } else if (supportMean >= 0.72 && riskCount === 0 && n >= 4) {
    verdict = 'authentic';
  } else if (supportMean >= 0.62 && riskCount <= 1 && n >= 3) {
    verdict = 'mostly_authentic';
  } else if (supportMean >= 0.52 && riskCount <= 2) {
    verdict = 'mostly_authentic';
  } else {
    verdict = 'inconclusive';
  }

  if (n < 3 && verdict === 'authentic') verdict = 'mostly_authentic';
  if (n < 2) verdict = 'inconclusive';

  let confidence =
    verdict === 'suspicious'
      ? 0.52 + Math.min(0.28, riskCount * 0.06 + (1 - supportMean) * 0.25)
      : verdict === 'authentic'
        ? 0.58 + Math.min(0.26, supportMean * 0.28)
        : verdict === 'mostly_authentic'
          ? 0.5 + Math.min(0.3, supportMean * 0.32 - riskCount * 0.04)
          : 0.42 + Math.min(0.22, Math.abs(supportMean - 0.5));
  confidence = Math.max(0.38, Math.min(0.86, confidence));
  if (verdict === 'inconclusive') confidence = Math.min(confidence, 0.72);
  if (n < 4) confidence = Math.min(confidence, verdict === 'authentic' ? 0.78 : 0.74);

  const summaryParts = [
    `Conservative authenticity read from ${n} sampled frame(s); mean support score ≈ ${(supportMean * 100).toFixed(0)}% (internal, not user-facing proof).`,
    verdict === 'authentic'
      ? 'Several independent cues line up with ordinary camera-like capture on samples — uncertainty remains outside sampled times.'
      : verdict === 'mostly_authentic'
        ? 'Most sampled frames look camera-like with limited red flags; minor inconsistencies or compression may remain.'
        : verdict === 'suspicious'
          ? 'Multiple forensic-style risk flags appeared on samples; manual review is appropriate — this is not a definitive fake label.'
          : 'Evidence was mixed, sparse, or low-signal for a stronger authenticity stance.',
  ];
  const summary = summaryParts.join(' ');

  const positiveAuthenticitySignals = buildPositiveAuthenticitySignals(authenticityAnalysis);
  const riskFactors = buildRiskFactorsMerged(authenticityAnalysis, frameRows);

  const frameResults = frameRows.map((f) => ({
    frameIndex: f.frameIndex,
    timestampMs: f.timestampMs,
    authenticitySupportScore:
      typeof f.authenticitySupportScore === 'number' && Number.isFinite(f.authenticitySupportScore)
        ? Math.max(0, Math.min(1, f.authenticitySupportScore))
        : 0.45,
    observations: mergeStringList(
      [],
      [
        ...authStrArr(f.motionConsistency?.observations, 4),
        ...authStrArr(f.temporalArtifacts?.observations, 4),
        ...authStrArr(f.textureAndDetail?.observations, 3),
      ],
      12,
    ),
  }));

  const timeline = frameRows
    .filter((f) => typeof f.authenticitySupportScore === 'number' && f.authenticitySupportScore < 0.48)
    .map((f) => ({
      frameIndex: f.frameIndex,
      timestampMs: f.timestampMs,
      note: 'Lower per-frame authenticity support (still probabilistic).',
      severity: f.authenticitySupportScore < 0.38 ? 'high' : 'medium',
    }));

  return {
    verdict,
    confidence,
    summary,
    authenticityAnalysis,
    positiveAuthenticitySignals,
    riskFactors,
    limitations,
    frameResults,
    timeline,
  };
}

function hybridModelTemporalArtifactHit(a) {
  const t = a?.temporalArtifacts;
  if (!t) return false;
  return !!(t.objectMorphingDetected || t.identityDriftDetected || t.geometryInconsistencyDetected || t.temporalGhostingDetected);
}

function hybridMeanFrameSupport(frameResults) {
  if (!Array.isArray(frameResults) || !frameResults.length) return 0.48;
  let s = 0;
  let c = 0;
  for (const f of frameResults) {
    const v = Number(f?.authenticitySupportScore);
    if (Number.isFinite(v)) {
      s += v;
      c++;
    }
  }
  return c ? s / c : 0.48;
}

function buildHybridForensicScores(authenticityAnalysis, clientForensic, gptEpistemic01) {
  const c = clientForensic;
  const motionRealism = c
    ? Math.max(0, Math.min(1, 1 - c.opticalFlowMagStd / (c.opticalFlowMagMean + 0.55 + 1e-6)))
    : authenticityAnalysis.motionConsistency.movementRealism;
  const temporalConsistency = c
    ? c.temporalCoherence01 * 0.55 + authenticityAnalysis.motionConsistency.temporalConsistency * 0.45
    : authenticityAnalysis.motionConsistency.temporalConsistency;
  const facialStability = c
    ? c.centralStability01
    : authenticityAnalysis.facialAnalysis.facialGeometryStable
      ? 0.62
      : 0.45;
  const opticalForensics = c
    ? (c.laplacianNoise01 + c.compressionHistogram01) / 2
    : ((authenticityAnalysis.opticalCharacteristics.sensorNoisePresent ? 0.58 : 0.48) +
        (authenticityAnalysis.opticalCharacteristics.compressionLooksAuthentic ? 0.58 : 0.48)) /
      2;
  const objectStability = c
    ? (c.edgeStability01 + (1 - c.verticalBandJitterRisk01)) / 2
    : (authenticityAnalysis.objectStability.geometryStable ? 0.6 : 0.42) * 0.5 +
      authenticityAnalysis.objectStability.handConsistency * 0.5;
  const environmentalRealism = c ? c.pairSimilarity01 : authenticityAnalysis.environmentalPhysics.movementTimingPlausible ? 0.58 : 0.46;
  const gptReasoningConfidence =
    typeof gptEpistemic01 === 'number' && Number.isFinite(gptEpistemic01)
      ? Math.max(0, Math.min(1, gptEpistemic01))
      : 0.55;
  const weightedSupport01 =
    0.25 * temporalConsistency +
    0.2 * facialStability +
    0.15 * motionRealism +
    0.15 * opticalForensics +
    0.1 * objectStability +
    0.05 * environmentalRealism +
    0.1 * gptReasoningConfidence;
  return {
    temporalConsistency,
    facialStability,
    motionRealism,
    opticalForensics,
    objectStability,
    environmentalRealism,
    gptReasoningConfidence,
    weightedSupport01: Math.max(0, Math.min(1, weightedSupport01)),
  };
}

async function hybridAuthenticityGptReasoningPass(baseAgg, clientForensic, forensicScores) {
  try {
    const apiKey = typeof process.env.OPENAI_API_KEY === 'string' ? process.env.OPENAI_API_KEY.trim() : '';
    if (!isUsableOpenAiApiKey(apiKey)) return { gptEpistemic01: null, gptNotes: [], adjustment: 'none' };
    const model = (process.env.OPENAI_HYBRID_AUTH_MODEL ?? 'gpt-4o-mini').trim() || 'gpt-4o-mini';
    const user = JSON.stringify({
      instruction:
        'Interpret only these summaries. Do not claim 100% accuracy, legal proof, or definitive authenticity.',
      baseVerdict: baseAgg.verdict,
      baseConfidence: baseAgg.confidence,
      forensicScoreCard: forensicScores,
      clientHeuristicCV: clientForensic,
      llmRiskBullets: (baseAgg.riskFactors || []).slice(0, 10),
    });
    const data = await openAiChatCompletion(apiKey, {
      model,
      temperature: 0,
      max_tokens: 400,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You reconcile sparse-frame vision flags with on-device CV heuristics. Output ONLY JSON: {"epistemicConfidence01":number between 0 and 1 (confidence in your commentary, NOT authenticity),"notes":string[] max 6 short strings,"adjustment":"none"|"prefer_inconclusive"|"allow_suspicious"}. Never state the video is definitely real or fake.',
        },
        { role: 'user', content: user },
      ],
    });
    const content = data?.choices?.[0]?.message?.content;
    const obj = tryExtractJsonObjectMaybe(typeof content === 'string' ? content : '');
    if (!obj || typeof obj !== 'object') return { gptEpistemic01: null, gptNotes: [], adjustment: 'none' };
    const ep = Number(obj.epistemicConfidence01);
    const gptEpistemic01 = Number.isFinite(ep) ? Math.max(0, Math.min(1, ep)) : null;
    const notes = Array.isArray(obj.notes)
      ? obj.notes.filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 200)).filter(Boolean).slice(0, 6)
      : [];
    const adj = typeof obj.adjustment === 'string' ? obj.adjustment.trim().toLowerCase() : 'none';
    const adjustment =
      adj === 'prefer_inconclusive' || adj === 'allow_suspicious' || adj === 'none' ? adj : 'none';
    return { gptEpistemic01, gptNotes: notes, adjustment };
  } catch {
    return { gptEpistemic01: null, gptNotes: [], adjustment: 'none' };
  }
}

async function applyHybridAuthenticityPipeline(baseAgg, clientForensic, _perFrameRows) {
  const supportMean = hybridMeanFrameSupport(baseAgg.frameResults);
  const riskCount = countRiskFlagsMerged(baseAgg.authenticityAnalysis);
  const forensicScoresDraft = buildHybridForensicScores(baseAgg.authenticityAnalysis, clientForensic, 0.55);
  const gpt = await hybridAuthenticityGptReasoningPass(baseAgg, clientForensic, forensicScoresDraft);
  const forensicScores = buildHybridForensicScores(
    baseAgg.authenticityAnalysis,
    clientForensic,
    gpt.gptEpistemic01 ?? 0.55,
  );

  let verdict = baseAgg.verdict;
  let confidence = baseAgg.confidence;
  const limitations = mergeStringList(
    mergeStringList(
      baseAgg.limitations || [],
      (clientForensic?.limitations || []).map((x) => `[device CV] ${x}`),
      22,
    ),
    [
      'Hybrid layer: on-device heuristics approximate temporal/optical cues — not OpenCV/MediaPipe ground truth.',
      'GPT text pass only interprets supplied metrics; it does not independently authenticate pixels.',
      'Results are probabilistic and may not be fully accurate.',
    ],
    30,
  );

  const strongClientTemporal = clientForensic && clientForensic.temporalCoherence01 >= 0.64;
  const weakClientTemporal = clientForensic && clientForensic.temporalCoherence01 < 0.38;
  const clientMorphProxy = clientForensic && clientForensic.verticalBandJitterRisk01 >= 0.6;

  if (
    verdict === 'suspicious' &&
    strongClientTemporal &&
    !hybridModelTemporalArtifactHit(baseAgg.authenticityAnalysis) &&
    riskCount <= 2 &&
    supportMean >= 0.5
  ) {
    verdict = 'mostly_authentic';
    confidence = Math.min(confidence, 0.72);
  }

  if ((verdict === 'authentic' || verdict === 'mostly_authentic') && weakClientTemporal) {
    verdict = 'inconclusive';
    confidence = Math.min(confidence, 0.68);
  }

  if (
    verdict === 'suspicious' &&
    riskCount >= 3 &&
    (hybridModelTemporalArtifactHit(baseAgg.authenticityAnalysis) || clientMorphProxy) &&
    (!clientForensic || clientForensic.temporalCoherence01 < 0.52)
  ) {
    verdict = 'likely_ai_generated';
    confidence = Math.min(0.82, confidence + 0.05);
  }

  if (gpt.adjustment === 'prefer_inconclusive' && (gpt.gptEpistemic01 ?? 0) < 0.7) {
    if (verdict === 'suspicious' || verdict === 'likely_ai_generated') verdict = 'inconclusive';
    confidence = Math.min(confidence, 0.66);
  }

  if ((verdict === 'suspicious' || verdict === 'likely_ai_generated') && forensicScores.weightedSupport01 < 0.7) {
    verdict = 'inconclusive';
    confidence = Math.min(confidence, 0.64);
  }

  const suspiciousSignals = mergeStringList([], [...(baseAgg.riskFactors || []), ...gpt.gptNotes], 18);
  const positiveAuthenticitySignals = mergeStringList(
    [],
    [...(baseAgg.positiveAuthenticitySignals || []), ...(gpt.gptNotes.length ? [`Analyst notes: ${gpt.gptNotes[0]}`] : [])],
    18,
  );

  let summary = baseAgg.summary;
  if (gpt.gptNotes.length) {
    summary = `${summary} GPT synthesis: ${gpt.gptNotes.join(' ')}`.trim().slice(0, 7900);
  }

  return {
    ...baseAgg,
    verdict,
    confidence,
    summary,
    limitations,
    positiveAuthenticitySignals,
    riskFactors: baseAgg.riskFactors,
    suspiciousSignals,
    forensicScores,
    hybridGptNotes: gpt.gptNotes,
  };
}

/**
 * OpenAI-first batched video screening shared by /api/predict-video and /api/verify-video-authenticity.
 */
async function runPredictVideoScreeningCore(sortedFrames, videoMetadata) {
  const videoAggStarted = Date.now();
  let perFrame = null;
  const canBatchOpenAi =
    isUsableOpenAiApiKey(process.env.OPENAI_API_KEY) &&
    sortedFrames.length >= 2 &&
    sortedFrames.length <= PREDICT_VIDEO_OPENAI_BATCH_MAX;

  if (canBatchOpenAi) {
    try {
      const batchRows = await runOpenAiVideoBatchScreening({
        apiKey: process.env.OPENAI_API_KEY.trim(),
        frames: sortedFrames,
        videoMetadata,
        timeoutMs: Math.min(420000, OPENAI_TIMEOUT_MS * Math.max(3, sortedFrames.length)),
      });
      if (batchRows && batchRows.length === sortedFrames.length) {
        perFrame = batchRows;
      }
    } catch (batchErr) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[api/predict-video] OpenAI batch screening failed; falling back per-frame:', batchErr);
      }
      perFrame = null;
    }
  }

  if (!perFrame) {
    perFrame = await runPredictVideoPool(
      sortedFrames,
      PREDICT_VIDEO_FRAME_CONCURRENCY,
      async (f) => {
        const payload = {
          imageUrl: '',
          imageBase64: f.imageBase64,
          mimeType: f.mimeType,
        };
        const meta = { frameIndex: f.frameIndex, timestampMs: f.timestampMs, videoMeta: videoMetadata };
        return fetchVideoPredictPerFrameVision(payload, meta);
      },
    );
  }

  perFrame.sort((a, b) => a.frameIndex - b.frameIndex);
  return aggregateVideoPredictServerFrames(perFrame, videoMetadata, {
    processingTimeMs: Date.now() - videoAggStarted,
  });
}

function respondVideoScreeningError(res, err) {
  const { code, status, message } = normalizeApiError(err);
  if (code === 'CONFIG') {
    if (!loggedPredictImageConfigMissing) {
      loggedPredictImageConfigMissing = true;
      console.error('[api/video-screening] Vision API keys missing: set OPENAI_API_KEY or OPENROUTER_API_KEY in server/.env.');
    }
    apiErrorJson(
      res,
      500,
      'OPENAI_NOT_CONFIGURED',
      'AI analysis is not configured. Add OPENAI_API_KEY to server/.env and restart the backend.',
    );
    return;
  }
  if (code === 'UPSTREAM_HTTP' && status === 401) {
    apiErrorJson(
      res,
      401,
      'OPENAI_AUTH',
      'OpenAI rejected the API key or token. Check OPENAI_API_KEY in server/.env and restart the server.',
    );
    return;
  }
  if (code === 'UPSTREAM_HTTP' || code === 'UPSTREAM_PARSE' || code === 'PARSE_MODEL' || code === 'UPSTREAM_TIMEOUT') {
    apiErrorJson(res, 502, 'OPENAI_ERROR', 'AI analysis failed. Please try again.');
    return;
  }
  console.error('[api/video-screening]', message);
  apiErrorJson(res, 500, 'OPENAI_ERROR', 'AI analysis failed. Please try again.');
}

async function handleVerifyVideoAuthenticityPost(req, res) {
  const v = validatePredictVideoBody(req.body);
  if (v.error) {
    const errCode = v.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR';
    apiErrorJson(res, v.status ?? 400, errCode, v.error);
    return;
  }
  const { frames, videoId, videoMetadata } = v;
  if (frames.length < AUTH_VERIFY_MIN_FRAMES) {
    apiErrorJson(
      res,
      400,
      'VALIDATION_ERROR',
      `At least ${AUTH_VERIFY_MIN_FRAMES} frames are required for authenticity verification.`,
    );
    return;
  }
  const sortedFrames = [...frames].sort((a, b) => a.frameIndex - b.frameIndex);
  try {
    if (process.env.NODE_ENV !== 'production' && videoId) {
      console.log('[api/verify-video-authenticity] videoId=', videoId, 'frames=', sortedFrames.length);
    }
    const aggregated = await runPredictVideoScreeningCore(sortedFrames, videoMetadata);
    safeJson(res, aggregated);
  } catch (err) {
    respondVideoScreeningError(res, err);
  }
}

async function handlePredictVideoPost(req, res) {
  const v = validatePredictVideoBody(req.body);
  if (v.error) {
    const errCode = v.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR';
    apiErrorJson(res, v.status ?? 400, errCode, v.error);
    return;
  }
  const { frames, videoId, videoMetadata } = v;
  const sortedFrames = [...frames].sort((a, b) => a.frameIndex - b.frameIndex);

  try {
    if (process.env.NODE_ENV !== 'production' && videoId) {
      console.log('[api/predict-video] videoId=', videoId, 'frames=', sortedFrames.length);
    }
    const aggregated = await runPredictVideoScreeningCore(sortedFrames, videoMetadata);
    safeJson(res, aggregated);
  } catch (err) {
    respondVideoScreeningError(res, err);
  }
}

app.post('/api/verify-video-authenticity', handleVerifyVideoAuthenticityPost);
app.post('/api/predict-video', handlePredictVideoPost);

app.get('/api/explain', async (req, res) => {
  const qr = typeof req.query.result === 'string' ? req.query.result : undefined;
  const qc = req.query.confidence;
  if (
    qr != null &&
    qc !== undefined &&
    (qr === 'authentic' || qr === 'ai_generated')
  ) {
    await handleExplainRequest(res, { result: qr, confidence: qc });
    return;
  }

  const hostSample = `${req.protocol}://${req.get('host')}`;
  res.status(200).json({
    message: '/api/explain supports POST JSON or GET with query params.',
    browserExampleUrl: `${hostSample}/api/explain?result=ai_generated&confidence=65`,
    postExample: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { result: 'ai_generated', confidence: 65 },
    },
  });
});

app.post('/api/explain', async (req, res) => {
  await handleExplainRequest(res, req.body);
});

app.use((req, res) => {
  if (res.headersSent) return;
  apiErrorJson(res, 404, 'NOT_FOUND', 'No handler for this path.');
});

app.use((err, _req, res, _next) => {
  if (res.headersSent) return;
  const { message } = normalizeApiError(err);
  console.error('[api] unhandled route error:', message);
  apiErrorJson(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred. Please try again.');
});

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST ?? '0.0.0.0';
const server = app.listen(PORT, HOST, () => {
  console.log(`[backend] listening on http://${HOST}:${PORT} (LAN: use this machine's IPv4 + port)`);
  const v = visionProviderSummary();
  if (v === 'none') {
    console.error(
      '[backend] Vision API keys missing: set OPENAI_API_KEY or OPENROUTER_API_KEY in server/.env (or root .env). POST /api/predict-image will return 500 until then.',
    );
  } else {
    console.log(`[backend] /api/predict-image provider: ${v}`);
  }
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `[backend] Port ${PORT} is already in use (another node/express instance?). Close it or set PORT in backend/.env. Windows: netstat -ano | findstr ":${PORT}" then taskkill /PID <pid> /F`,
    );
    process.exit(1);
  }
  console.error('[backend]', err);
  process.exit(1);
});
