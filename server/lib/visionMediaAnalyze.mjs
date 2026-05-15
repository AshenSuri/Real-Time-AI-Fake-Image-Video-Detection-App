/**
 * Shared forensic vision analysis: strict JSON prompt, safe parse, normalization,
 * and guaranteed insight fields (summary, reasoning, artifacts, recommendation).
 * API keys are never logged from here.
 */

import OpenAI from 'openai';
import { resolveOpenAiVisionModelName } from './aiFakeImageVision.mjs';

export const FORENSIC_SYSTEM = `You are a forensic media authenticity analyst. You must reply with ONLY one JSON object (no markdown, no code fences, no text before or after JSON). Never claim legal proof or 100% accuracy.`;

const FORENSIC_USER_BASE = `You are a forensic media authenticity analyst. Analyze the provided image or video frame for signs of AI generation, deepfake manipulation, or authenticity.

You must decide one of:
- real
- ai_generated
- uncertain

Analyze visible evidence including:
- face shape consistency
- eyes, teeth, ears, fingers, hands, hairline
- skin texture and pores
- lighting and shadows
- background geometry
- object boundaries
- text/logo distortion
- clothing patterns
- reflection consistency
- compression artifacts
- unnatural smoothness
- GAN/diffusion artifacts
- temporal inconsistency if this is a video frame

Return STRICT JSON only. No markdown. No explanation outside JSON.

JSON schema:
{
  "label": "real" | "ai_generated" | "uncertain",
  "confidence": 0.0,
  "fakeProbability": 0.0,
  "realProbability": 0.0,
  "summary": "One clear sentence explaining the result.",
  "reasoning": [
    "Specific visible reason 1.",
    "Specific visible reason 2.",
    "Specific visible reason 3."
  ],
  "detectedArtifacts": [
    "Specific indicator 1",
    "Specific indicator 2"
  ],
  "recommendation": "Short user-friendly recommendation."
}

Rules:
- confidence, fakeProbability, and realProbability must be between 0 and 1.
- Do not use percentages.
- Do not invent evidence.
- If evidence is weak, choose uncertain.
- If realProbability >= 0.65 and fakeProbability < 0.45, choose real.
- If fakeProbability >= 0.65 and realProbability < 0.45, choose ai_generated.
- Otherwise choose uncertain.
- For real media, reasoning must explain absence of AI artifacts and presence of natural consistency.
- For AI-generated media, reasoning must explain visible suspicious indicators.
- For uncertain media, reasoning must explain why the evidence is insufficient.`;

const INSIGHT_FALLBACK = {
  real: {
    summary:
      'The media appears authentic because no strong AI-generation or manipulation indicators were detected.',
    reasoning: [
      'Facial and structural details appear visually consistent.',
      'Lighting, shadows, and background elements do not show strong manipulation signs.',
      'The prediction confidence favors authentic media.',
    ],
    detectedArtifacts: ['No strong AI artifacts detected'],
    recommendation:
      'This result appears authentic, but manual review is recommended for important use cases.',
  },
  ai_generated: {
    summary:
      'The media may be AI-generated because visual inconsistencies or synthetic patterns were detected.',
    reasoning: [
      'Some visual details appear inconsistent with natural media.',
      'Texture, object boundaries, or background elements may indicate synthetic generation.',
      'The prediction confidence favors AI-generated media.',
    ],
    detectedArtifacts: ['Possible synthetic texture', 'Possible visual inconsistency'],
    recommendation: 'Treat this media carefully and verify it using another trusted source.',
  },
  uncertain: {
    summary:
      'The system could not confidently determine whether this media is authentic or AI-generated.',
    reasoning: [
      'The visual evidence is not strong enough for a reliable classification.',
      'The confidence score is below the safe decision threshold.',
      'Manual review or another verification method is recommended.',
    ],
    detectedArtifacts: ['Insufficient reliable indicators'],
    recommendation: 'Please review this media manually before trusting the result.',
  },
};

export function stripCodeFences(text) {
  let t = String(text ?? '').trim();
  if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '');
  }
  return t.trim();
}

export function tryExtractStructuredJsonObject(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = stripCodeFences(text);
  const start = trimmed.indexOf('{');
  const slice = start >= 0 ? trimmed.slice(start) : trimmed;
  try {
    const o = JSON.parse(slice.trim());
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch {
    const m = slice.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      const o = JSON.parse(m[0]);
      return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
    } catch {
      return null;
    }
  }
}

function clamp01(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return null;
  if (n > 1.0001) return Math.max(0, Math.min(1, n / 100));
  return Math.max(0, Math.min(1, n));
}

function strArr(v, max) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x) => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, max);
}

export function coerceReasoningArray(val, max = 14) {
  if (Array.isArray(val)) return strArr(val, max);
  if (typeof val === 'string') {
    const t = val.trim();
    if (!t) return [];
    const parts = t
      .split(/\n+|[•*]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1) return parts.slice(0, max);
    return t.length ? [t.slice(0, 2000)] : [];
  }
  return [];
}

/** Normalize model text to pipeline label. */
export function normalizeSynonymLabel(raw) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
  if (!s) return 'uncertain';
  if (
    s === 'fake' ||
    s === 'ai' ||
    s === 'ai_generated' ||
    s === 'generated' ||
    s === 'deepfake' ||
    s === 'synthetic' ||
    s.includes('likely_ai') ||
    (s.includes('ai') && s.includes('gener'))
  ) {
    return 'ai_generated';
  }
  if (
    s === 'authentic' ||
    s === 'original' ||
    s === 'human' ||
    s === 'real' ||
    s.includes('real_image') ||
    (s.includes('real') && !s.includes('unreal'))
  ) {
    return 'real';
  }
  if (s === 'uncertain' || s === 'unknown' || s === 'inconclusive' || s === 'ambiguous') return 'uncertain';
  return 'uncertain';
}

export function displayLabelFor(label) {
  if (label === 'real') return 'Authentic';
  if (label === 'ai_generated') return 'AI Generated';
  return 'Uncertain';
}

/**
 * Backend decision rules after numeric normalization (overrides weak model labels).
 */
export function deriveFinalLabel(fakeP, realP, confidence01) {
  const f = clamp01(fakeP) ?? 0.5;
  const r = clamp01(realP) ?? 0.5;
  const c = clamp01(confidence01) ?? Math.max(f, r);
  if (c < 0.6) return 'uncertain';
  if (Math.abs(f - r) < 0.12) return 'uncertain';
  if (f >= 0.65 && r < 0.45) return 'ai_generated';
  if (r >= 0.65 && f < 0.45) return 'real';
  return 'uncertain';
}

export function ensureInsightBundle(label, partial = {}) {
  const L = label === 'real' || label === 'ai_generated' ? label : 'uncertain';
  const fb = INSIGHT_FALLBACK[L];
  const summary =
    typeof partial.summary === 'string' && partial.summary.trim()
      ? partial.summary.trim().slice(0, 2000)
      : fb.summary;
  let reasoning = coerceReasoningArray(partial.reasoning, 14);
  if (!reasoning.length) reasoning = [...fb.reasoning];
  let detectedArtifacts = strArr(partial.detectedArtifacts ?? partial.detected_artifacts, 14);
  if (!detectedArtifacts.length) detectedArtifacts = [...fb.detectedArtifacts];
  const recommendation =
    typeof partial.recommendation === 'string' && partial.recommendation.trim()
      ? partial.recommendation.trim().slice(0, 1200)
      : fb.recommendation;
  return { summary, reasoning, detectedArtifacts, recommendation, displayLabel: displayLabelFor(L) };
}

/**
 * Parse arbitrary model JSON into clamped probabilities + final label + filled insights.
 */
export function finalizeVisionCoreFromModelObject(obj) {
  if (!obj || typeof obj !== 'object') return null;

  let fakeP = clamp01(obj.fakeProbability ?? obj.fake_probability ?? obj.aiProbability ?? obj.ai_probability);
  let realP = clamp01(obj.realProbability ?? obj.real_probability ?? obj.authenticProbability);
  let conf = clamp01(obj.confidence);

  const labelHint = normalizeSynonymLabel(obj.label ?? obj.verdict);

  if (fakeP == null && realP == null) {
    const c = conf ?? 0.55;
    if (labelHint === 'ai_generated') {
      fakeP = c;
      realP = 1 - c;
    } else if (labelHint === 'real') {
      realP = c;
      fakeP = 1 - c;
    } else {
      fakeP = 0.48;
      realP = 0.48;
    }
  } else {
    if (fakeP == null && realP != null) fakeP = Math.max(0, Math.min(1, 1 - realP));
    if (realP == null && fakeP != null) realP = Math.max(0, Math.min(1, 1 - fakeP));
  }
  if (fakeP == null || realP == null) {
    fakeP = 0.5;
    realP = 0.5;
  }
  const sum = fakeP + realP;
  if (sum > 1.02 && sum > 0) {
    fakeP /= sum;
    realP /= sum;
  }
  if (conf == null) conf = Math.max(fakeP, realP);

  const finalLabel = deriveFinalLabel(fakeP, realP, conf);
  const outConf =
    finalLabel === 'ai_generated' ? fakeP : finalLabel === 'real' ? realP : Math.min(Math.max(fakeP, realP, conf), 0.95);

  const bundle = ensureInsightBundle(finalLabel, {
    summary: typeof obj.summary === 'string' ? obj.summary : undefined,
    reasoning: coerceReasoningArray(obj.reasoning ?? obj.reasons ?? obj.rationale, 14),
    detectedArtifacts: strArr(obj.detectedArtifacts ?? obj.detected_artifacts ?? obj.artifacts ?? obj.riskFactors, 14),
    recommendation: typeof obj.recommendation === 'string' ? obj.recommendation : undefined,
  });

  return {
    label: finalLabel,
    confidence: outConf,
    fakeProbability: fakeP,
    realProbability: realP,
    summary: bundle.summary,
    reasoning: bundle.reasoning,
    detectedArtifacts: bundle.detectedArtifacts,
    recommendation: bundle.recommendation,
    displayLabel: bundle.displayLabel,
  };
}

export function forensicUserPromptForImage() {
  return FORENSIC_USER_BASE;
}

export function forensicUserPromptForFrame(meta) {
  const fi = Number(meta?.frameIndex);
  const ts = Number(meta?.timestampMs);
  return `${FORENSIC_USER_BASE}

Also include in the SAME JSON object:
- "frameIndex": ${Number.isFinite(fi) ? Math.round(fi) : 0} (number, must match exactly)
- "timestampMs": ${Number.isFinite(ts) ? Math.round(ts) : 0} (number, must match exactly)`;
}

/**
 * OpenAI vision call + normalization. Used by image routes and shared pipeline.
 *
 * @param {{ apiKey: string; imageDataUrl: string; mimeType?: string; mediaType?: 'image'|'video_frame'; frameMeta?: { frameIndex: number; timestampMs: number }; timeoutMs?: number; providerId?: string }} opts
 */
export async function analyzeMediaWithVisionAI(opts) {
  const { apiKey, imageDataUrl } = opts;
  const mediaType = opts.mediaType === 'video_frame' ? 'video_frame' : 'image';
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : 120000;
  const model = resolveOpenAiVisionModelName();
  const t0 = Date.now();
  const client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });
  const userText =
    mediaType === 'video_frame' && opts.frameMeta
      ? forensicUserPromptForFrame(opts.frameMeta)
      : forensicUserPromptForImage();

  const userContent = [
    { type: 'text', text: userText },
    { type: 'image_url', image_url: { url: imageDataUrl } },
  ];
  const baseMessages = [
    { role: 'system', content: FORENSIC_SYSTEM },
    { role: 'user', content: userContent },
  ];

  async function complete(messages) {
    return client.chat.completions.create({
      model,
      temperature: 0,
      max_tokens: 2400,
      response_format: { type: 'json_object' },
      messages,
    });
  }

  let completion = await complete(baseMessages);
  let raw = completion?.choices?.[0]?.message?.content;
  let parsedObj = tryExtractStructuredJsonObject(raw);
  let core = parsedObj ? finalizeVisionCoreFromModelObject(parsedObj) : null;

  if (!core) {
    const retryMessages = [
      ...baseMessages,
      {
        role: 'user',
        content:
          'Your previous JSON was invalid or missing required keys. Reply with ONLY one JSON object with keys: label ("real"|"ai_generated"|"uncertain"), confidence (0-1), fakeProbability (0-1), realProbability (0-1), reasoning (array of strings), detectedArtifacts (array of strings), summary (string), recommendation (string). No markdown.',
      },
    ];
    completion = await complete(retryMessages);
    raw = completion?.choices?.[0]?.message?.content;
    parsedObj = tryExtractStructuredJsonObject(raw);
    core = parsedObj ? finalizeVisionCoreFromModelObject(parsedObj) : null;
  }

  const processingTimeMs = Date.now() - t0;
  const provider = typeof opts.providerId === 'string' ? opts.providerId : 'openai';

  if (!core) {
    const fb = ensureInsightBundle('uncertain', {
      summary: 'The vision model did not return usable structured JSON after a correction attempt.',
    });
    return {
      label: 'uncertain',
      confidence: 0.5,
      fakeProbability: 0.5,
      realProbability: 0.5,
      reasoning: fb.reasoning,
      detectedArtifacts: fb.detectedArtifacts,
      summary: fb.summary,
      recommendation: fb.recommendation,
      displayLabel: fb.displayLabel,
      provider,
      model,
      rawModelOutput: typeof raw === 'string' ? raw.slice(0, 4000) : '',
      parsedModel: null,
      processingTimeMs,
    };
  }

  if (process.env.NODE_ENV !== 'production') {
    console.log('[visionMediaAnalyze] provider=', provider, 'model=', model);
    console.log('[visionMediaAnalyze] raw (trunc)=', String(raw ?? '').slice(0, 500));
    console.log(
      '[visionMediaAnalyze] parsed label/conf',
      JSON.stringify({
        label: core.label,
        confidence: core.confidence,
        summaryPresent: Boolean(core.summary?.trim()),
        reasoningCount: core.reasoning?.length ?? 0,
        artifactCount: core.detectedArtifacts?.length ?? 0,
      }),
    );
    console.log(
      '[visionMediaAnalyze] normalized response',
      JSON.stringify({
        label: core.label,
        displayLabel: core.displayLabel,
        confidence: core.confidence,
        fakeProbability: core.fakeProbability,
        realProbability: core.realProbability,
      }),
    );
  }

  return {
    ...core,
    provider,
    model,
    rawModelOutput: typeof raw === 'string' ? raw.slice(0, 4000) : '',
    parsedModel: { fakeProbability: core.fakeProbability, realProbability: core.realProbability },
    processingTimeMs,
  };
}
