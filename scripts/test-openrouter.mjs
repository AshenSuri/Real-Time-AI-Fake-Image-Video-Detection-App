/**
 * One-off connectivity check for OpenRouter. Reads ../.env (no secrets logged).
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, '..', '.env');

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

async function main() {
  let raw = '';
  try {
    raw = fs.readFileSync(envPath, 'utf8');
  } catch {
    console.error('FAIL: No .env file at project root. Copy .env.example to .env and set EXPO_PUBLIC_OPENROUTER_API_KEY.');
    process.exit(1);
  }

  const env = parseEnv(raw);
  const apiKey = (env.EXPO_PUBLIC_OPENROUTER_API_KEY ?? '').trim();
  const model = (env.EXPO_PUBLIC_OPENROUTER_MODEL ?? '').trim() || 'openrouter/free';

  if (!apiKey) {
    console.error(
      'FAIL: EXPO_PUBLIC_OPENROUTER_API_KEY is empty in .env. Paste your OpenRouter key, save, and run again.',
    );
    process.exit(1);
  }

  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://expo.dev',
      'X-Title': 'AI Fake Detection (scripts/test-openrouter)',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'Reply with exactly one word: ok' }],
    }),
  });

  const body = await res.text();
  if (!res.ok) {
    console.error(`FAIL: HTTP ${res.status}`);
    console.error(body.slice(0, 500));
    process.exit(1);
  }

  let data;
  try {
    data = JSON.parse(body);
  } catch {
    console.error('FAIL: Could not parse JSON response');
    console.error(body.slice(0, 300));
    process.exit(1);
  }

  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    console.error('FAIL: Unexpected response shape (no choices[0].message.content)');
    console.error(body.slice(0, 400));
    process.exit(1);
  }

  console.log('OK: OpenRouter replied.');
  console.log('Model used:', model);
  console.log('Assistant (trimmed):', content.trim());
  process.exit(0);
}

main().catch((e) => {
  console.error('FAIL:', e instanceof Error ? e.message : e);
  process.exit(1);
});
