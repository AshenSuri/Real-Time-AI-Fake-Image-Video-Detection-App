/**
 * Cross-platform POST /api/predict (no PowerShell / curl quirks).
 *
 * Usage (from backend/): npm run smoke-predict -- [authentic|ai_generated] [confidence]
 * Env: BASE_URL=http://localhost:3000 (default uses PORT below)
 */

/** Prefer BASE_URL when set. Otherwise assume dev server on 3000 unless SMOKE_PORT is set — do not reuse server PORT env (easily mismatched shell leftovers). */
const smokePort = Number(process.env.SMOKE_PORT);
const hostPort =
  Number.isFinite(smokePort) && smokePort > 0 ? smokePort : 3000;
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${hostPort}`).replace(/\/$/, '');
const resultArg = process.argv[2]?.toLowerCase();
const confidenceArg = Number(process.argv[3]);

const result =
  resultArg === 'ai_generated' || resultArg === 'fake' ? 'ai_generated' : 'authentic';
const confidence = Number.isFinite(confidenceArg) ? confidenceArg : 82;

let res;
try {
  res = await fetch(`${base}/api/predict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ result, confidence }),
  });
} catch (e) {
  const hint = `POST ${base}/api/predict failed (backend running on that host/port?). Override with BASE_URL=... or SMOKE_PORT=`;
  console.error(hint);
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

const raw = await res.text();
console.log(`HTTP ${res.status}`);
console.log(raw);
process.exit(res.ok ? 0 : 1);
