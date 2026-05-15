/**
 * Multi-frame OpenAI vision screening for POST /api/predict-video (all sampled frames in one call).
 * Keys stay server-side; never log bearer tokens.
 */

import OpenAI from 'openai';
import { resolveOpenAiVisionModelName } from './aiFakeImageVision.mjs';
import { finalizeVisionCoreFromModelObject } from './visionMediaAnalyze.mjs';
import { mapStructuredToVideoScreeningLabel } from './structuredVisionPipeline.mjs';

const SYSTEM = `You are a cautious video authenticity analyst. You see multiple still frames from ONE video, taken at known timestamps (not contiguous video). You must NOT claim certainty, legal proof, or 100% accuracy. You must return structured JSON only.

Analyze (only what is visible in stills; do not invent motion or off-frame facts):
- Cross-frame temporal plausibility: identity drift, inconsistent backgrounds, repeated objects, lighting that does not match geometry.
- Face stability and naturalness; hands and fingers; object persistence; background stability.
- Lighting, shadows, reflections; texture and fine-detail stability vs oversmoothing; compression blocks vs generative smoothness.
- Morphing-like edges, warped text/logos, unrealistic optical cues; noise/grain that looks like real sensor vs synthetic uniformity.
- Plausible camera/optics (DoF, exposure) vs impossible combinations — but professional DoF, grading, stabilization, sharpness, or cinematic polish alone are NOT evidence of synthesis.

Rules:
- Do NOT classify as AI-generated only because footage looks cinematic, sharp, color-graded, stabilized, shallow-DoF, or professionally edited.
- Prefer "inconclusive" when evidence is weak, contradictory, or could be explained by compression, filters, or re-encoding.
- Use "likely_ai_generated" only when MULTIPLE INDEPENDENT strong indicators appear across frames (not a single odd frame or one artifact).
- "Suspicious" for mixed or ambiguous evidence.
- Avoid hallucinated forensic claims; if unsure, say so in observations and lower confidence.

Output must list one object per input frame with the SAME frameIndex and timestampMs you were given.`;

function stripFences(t) {
  let s = String(t ?? '').trim();
  if (s.startsWith('```')) {
    s = s.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '');
  }
  return s.trim();
}

function normalizeVerdict(raw) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
  if (s === 'likely_ai' || (s.includes('likely') && s.includes('ai'))) return 'likely_ai_generated';
  if (s.includes('suspic')) return 'suspicious';
  if (s === 'authentic' || s === 'real') return 'authentic';
  if (s === 'inconclusive' || s === 'uncertain') return 'inconclusive';
  const ok = new Set(['authentic', 'suspicious', 'likely_ai_generated', 'inconclusive']);
  return ok.has(s) ? s : 'inconclusive';
}

function strArr(v, max) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x) => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, max);
}

/**
 * @param {string} text
 * @param {{ frameIndex: number; timestampMs: number }[]} expected
 */
export function tryParseVideoBatchScreeningJson(text, expected) {
  const s = stripFences(text);
  const i = s.indexOf('{');
  if (i < 0) return null;
  let root;
  try {
    root = JSON.parse(s.slice(i));
  } catch {
    return null;
  }
  if (!root || typeof root !== 'object') return null;
  const arr = root.frameResults;
  if (!Array.isArray(arr) || arr.length !== expected.length) return null;

  const expKey = (fi, ts) => `${fi}:${ts}`;
  const want = new Set(expected.map((e) => expKey(e.frameIndex, e.timestampMs)));
  const rows = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') return null;
    const fi = Number(item.frameIndex);
    const ts = Number(item.timestampMs);
    if (!Number.isInteger(fi) || !Number.isFinite(ts) || !want.has(expKey(fi, ts))) return null;

    const core = finalizeVisionCoreFromModelObject(item);
    if (core) {
      const label = mapStructuredToVideoScreeningLabel(core.label);
      const observations = strArr(item.observations, 10);
      const riskFactors = strArr(item.riskFactors, 10);
      const authenticitySignals = strArr(item.authenticitySignals, 10);
      const reasons = core.reasoning.length ? core.reasoning : riskFactors.length ? riskFactors : observations.slice(0, 6);
      const visualSignals = core.detectedArtifacts.length
        ? core.detectedArtifacts
        : authenticitySignals.length
          ? authenticitySignals
          : observations.slice(0, 6);
      rows.push({
        frameIndex: fi,
        timestampMs: Math.round(ts),
        structuredLabel: core.label,
        fakeProbability: core.fakeProbability,
        realProbability: core.realProbability,
        label,
        confidence: core.confidence,
        reasons,
        visualSignals,
        riskFactors: core.detectedArtifacts.length ? core.detectedArtifacts : reasons,
        authenticitySignals: core.reasoning.length ? core.reasoning.slice(0, 8) : authenticitySignals,
        observations: [...core.reasoning, ...core.detectedArtifacts, ...observations].slice(0, 14),
        parameterMatches: strArr(item.parameterMatches, 8),
        aiIndicators: strArr(item.aiIndicators, 8).length ? strArr(item.aiIndicators, 8) : core.detectedArtifacts,
        paramSlice: null,
        reasoning: core.reasoning,
        detectedArtifacts: core.detectedArtifacts,
        summary: core.summary,
        recommendation: core.recommendation,
        displayLabel: core.displayLabel,
      });
      continue;
    }

    const label = normalizeVerdict(item.verdict ?? item.label);
    let conf = Number(item.confidence);
    if (!Number.isFinite(conf)) conf = 0.45;
    if (conf > 1.0001) conf = Math.max(0, Math.min(1, conf / 100));
    conf = Math.max(0, Math.min(1, conf));
    const observations = strArr(item.observations, 10);
    const riskFactors = strArr(item.riskFactors, 10);
    const authenticitySignals = strArr(item.authenticitySignals, 10);
    const reasons = riskFactors.length ? riskFactors : observations.slice(0, 6);
    const visualSignals = authenticitySignals.length ? authenticitySignals : observations.slice(0, 6);
    rows.push({
      frameIndex: fi,
      timestampMs: Math.round(ts),
      label,
      confidence: conf,
      reasons,
      visualSignals,
      riskFactors: riskFactors.length ? riskFactors : reasons,
      authenticitySignals: authenticitySignals.length ? authenticitySignals : visualSignals,
      observations,
      parameterMatches: strArr(item.parameterMatches, 8),
      aiIndicators: strArr(item.aiIndicators, 8),
      paramSlice: null,
    });
  }
  rows.sort((a, b) => a.frameIndex - b.frameIndex);
  const sorted = [...expected].sort((a, b) => a.frameIndex - b.frameIndex);
  for (let k = 0; k < sorted.length; k++) {
    if (rows[k].frameIndex !== sorted[k].frameIndex || rows[k].timestampMs !== sorted[k].timestampMs) return null;
  }
  return rows;
}

function buildUserPrompt(frames, videoMeta) {
  const vm = videoMeta && typeof videoMeta === 'object' ? videoMeta : {};
  const dur =
    typeof vm.durationMs === 'number' && Number.isFinite(vm.durationMs) ? Math.round(vm.durationMs) : 'unknown';
  const lines = frames.map(
    (f) =>
      `- frameIndex=${f.frameIndex}, timestampMs=${f.timestampMs} (${(f.timestampMs / 1000).toFixed(2)}s)`,
  );
  return (
    `Video durationMs (client, may be approximate): ${dur}.\n` +
    `You are given ${frames.length} frames in order below. Each image corresponds to one line.\n\n` +
    lines.join('\n') +
    `\n\nReturn ONLY one JSON object:\n` +
    `{\n` +
    `  "frameResults": [\n` +
    `    {\n` +
    `      "frameIndex": <number>,\n` +
    `      "timestampMs": <number>,\n` +
    `      "fakeProbability": <number 0-1>,\n` +
    `      "realProbability": <number 0-1>,\n` +
    `      "reasoning": [<short strings, max 10>],\n` +
    `      "detectedArtifacts": [<short strings, max 10>],\n` +
    `      "observations": [<optional extra notes, max 6>]\n` +
    `    }\n` +
    `  ]\n` +
    `}\n` +
    `Include exactly ${frames.length} entries matching every frameIndex/timestampMs pair above. No markdown.`
  );
}

/**
 * @param {{ apiKey: string; frames: Array<{ frameIndex: number; timestampMs: number; imageBase64: string; mimeType: string }>; videoMetadata: object | null; timeoutMs: number }} opts
 * @returns {Promise<Array<Record<string, unknown>> | null>}
 */
export async function runOpenAiVideoBatchScreening(opts) {
  const { apiKey, frames, videoMetadata } = opts;
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : 180000;
  const model = resolveOpenAiVisionModelName();
  const sorted = [...frames].sort((a, b) => a.frameIndex - b.frameIndex);
  const expected = sorted.map((f) => ({ frameIndex: f.frameIndex, timestampMs: f.timestampMs }));

  const client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });

  const userParts = [{ type: 'text', text: buildUserPrompt(sorted, videoMetadata) }];
  for (const f of sorted) {
    const url = `data:${f.mimeType};base64,${f.imageBase64}`;
    userParts.push({ type: 'image_url', image_url: { url } });
  }

  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: userParts },
  ];

  async function complete(msgs) {
    return client.chat.completions.create({
      model,
      temperature: 0,
      max_tokens: 5000,
      response_format: { type: 'json_object' },
      messages: msgs,
    });
  }

  let completion = await complete(messages);
  let content = completion?.choices?.[0]?.message?.content;
  let parsed = tryParseVideoBatchScreeningJson(content, expected);
  if (!parsed) {
    messages.push({
      role: 'user',
      content:
        'Your previous reply was invalid or missing frameResults. Return ONLY one JSON object with key "frameResults" as an array. Each element must include frameIndex, timestampMs, fakeProbability (0-1), realProbability (0-1), reasoning (string array), detectedArtifacts (string array). Match every frameIndex and timestampMs you were given exactly.',
    });
    completion = await complete(messages);
    content = completion?.choices?.[0]?.message?.content;
    parsed = tryParseVideoBatchScreeningJson(content, expected);
  }
  return parsed;
}
