/**
 * OpenAI vision screening for still images (4-way verdict + structured fields).
 * Keys stay server-side only; never log bearer tokens.
 */

import OpenAI from 'openai';

const VERDICTS = new Set(['authentic', 'suspicious', 'likely_ai_generated', 'inconclusive']);

const SYSTEM_CAUTIOUS = `You are a cautious media authenticity analysis assistant. You analyze visual evidence for signs of AI generation or manipulation. You must not claim certainty or 100% accuracy. You must return structured JSON only. Prefer "inconclusive" when evidence is weak. Do not classify content as AI-generated based only on cinematic style, high resolution, beauty filters, stabilization, or professional lighting. Do not use the word "fake" as an absolute verdict; use calibrated language like "likely AI-generated" when appropriate.`;

const USER_IMAGE_INSTRUCTIONS = `Analyze this single image for signs of synthetic generation or heavy manipulation.

Examine (when visible): facial inconsistencies; hands/fingers; text/logos distortion; background artifacts; lighting/shadow consistency; texture smoothing; edge artifacts; unnatural symmetry; compression/noise plausibility; signs of editing or generation.

Return ONLY one JSON object (no markdown fences) with exactly these keys:
- "verdict": one of "authentic" | "suspicious" | "likely_ai_generated" | "inconclusive"
- "confidence": number from 0 to 1 (your certainty in the verdict, not "accuracy")
- "summary": string, 2–5 sentences, plain language
- "riskFactors": array of short strings (0–12 items), concrete visual reasons that raise concern (empty if none)
- "authenticitySignals": array of short strings (0–12 items), cues supporting a real capture or benign editing (empty if none)
- "limitations": array of short strings (1–8 items), must mention uncertainty and limits of image-only review

Calibration:
- Use "likely_ai_generated" only when multiple strong generative/manipulation cues are visible.
- Use "suspicious" for mixed/ambiguous evidence.
- Use "inconclusive" when evidence is thin, image is heavily compressed, or key regions are occluded.
- Use "authentic" only when the image broadly looks consistent with an unmodified or lightly edited real photograph and riskFactors are weak.`;

function stripCodeFences(text) {
  let t = String(text ?? '').trim();
  if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '');
  }
  return t.trim();
}

function normalizeVerdict(raw) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
  if (s === 'likely_ai' || s === 'likely_ai_generated' || (s.includes('likely') && s.includes('ai')))
    return 'likely_ai_generated';
  if (s === 'suspicious') return 'suspicious';
  if (s === 'inconclusive' || s === 'uncertain' || s === 'unknown') return 'inconclusive';
  if (s === 'authentic' || s === 'real' || s === 'genuine') return 'authentic';
  return VERDICTS.has(s) ? s : null;
}

function strArr(v, max) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x) => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, max);
}

/** @param {string} text */
export function tryParseImageScreeningJson(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = stripCodeFences(text);
  const start = trimmed.indexOf('{');
  const slice = start >= 0 ? trimmed.slice(start) : trimmed;
  try {
    const o = JSON.parse(slice.trim());
    if (!o || typeof o !== 'object') return null;
    const verdict = normalizeVerdict(o.verdict);
    if (!verdict) return null;
    let confidence = Number(o.confidence);
    if (!Number.isFinite(confidence)) return null;
    if (confidence > 1.0001) confidence = Math.max(0, Math.min(1, confidence / 100));
    confidence = Math.max(0, Math.min(1, confidence));
    const summary = typeof o.summary === 'string' ? o.summary.trim() : '';
    if (!summary) return null;
    const riskFactors = strArr(o.riskFactors, 12);
    const authenticitySignals = strArr(o.authenticitySignals, 12);
    let limitations = strArr(o.limitations, 8);
    if (!limitations.length) {
      limitations = [
        'Single-image review cannot prove origin or rule out undetectable manipulation.',
        'Automated visual screening may be wrong; this is not forensic or legal proof.',
      ];
    }
    return { verdict, confidence, summary, riskFactors, authenticitySignals, limitations };
  } catch {
    return null;
  }
}

export function resolveOpenAiVisionModelName() {
  const v =
    (process.env.OPENAI_VISION_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
  return v;
}

/**
 * @param {{ apiKey: string; imageDataUrl: string; timeoutMs?: number }} opts
 */
export async function runOpenAiImageFakeDetection(opts) {
  const { apiKey, imageDataUrl } = opts;
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : 120000;
  const model = resolveOpenAiVisionModelName();

  const client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });

  const userContent = [
    { type: 'text', text: USER_IMAGE_INSTRUCTIONS },
    { type: 'image_url', image_url: { url: imageDataUrl } },
  ];

  const baseMessages = [
    { role: 'system', content: SYSTEM_CAUTIOUS },
    { role: 'user', content: userContent },
  ];

  async function complete(messages) {
    return client.chat.completions.create({
      model,
      temperature: 0,
      max_tokens: 2200,
      response_format: { type: 'json_object' },
      messages,
    });
  }

  let completion = await complete(baseMessages);
  let content = completion?.choices?.[0]?.message?.content;
  let parsed = tryParseImageScreeningJson(content);

  if (!parsed) {
    const retryMessages = [
      ...baseMessages,
      {
        role: 'user',
        content:
          'Your previous output was missing required fields or had an invalid "verdict". Reply with ONLY one JSON object using keys: verdict, confidence, summary, riskFactors, authenticitySignals, limitations. verdict must be exactly one of: authentic, suspicious, likely_ai_generated, inconclusive.',
      },
    ];
    completion = await complete(retryMessages);
    content = completion?.choices?.[0]?.message?.content;
    parsed = tryParseImageScreeningJson(content);
  }

  if (!parsed) {
    return {
      verdict: 'inconclusive',
      confidence: 0.45,
      summary:
        'The screening model did not return usable structured JSON. Treat this result as inconclusive and review the image manually if needed.',
      riskFactors: [],
      authenticitySignals: [],
      limitations: [
        'Automated JSON parsing failed after a correction attempt.',
        'Visual screening cannot prove authenticity or synthetic origin.',
      ],
      model,
    };
  }

  return { ...parsed, model };
}
