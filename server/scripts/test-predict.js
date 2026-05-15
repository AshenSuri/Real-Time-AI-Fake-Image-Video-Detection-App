/**
 * Dev helper: POST one local image to /api/predict-image and print key insight fields.
 *
 * Usage (from server/): npm run test-predict -- path/to/image.jpg
 * Env: BASE_URL=http://127.0.0.1:3000 (default port 3000)
 */

import fs from 'node:fs';
import path from 'node:path';

const smokePort = Number(process.env.SMOKE_PORT);
const hostPort = Number.isFinite(smokePort) && smokePort > 0 ? smokePort : 3000;
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${hostPort}`).replace(/\/$/, '');

const imagePath = process.argv[2];
if (!imagePath) {
  console.error('Usage: npm run test-predict -- <path-to-image.jpg|png|webp>');
  console.error('Env: BASE_URL, SMOKE_PORT');
  process.exit(1);
}

const p = path.resolve(imagePath);
if (!fs.existsSync(p)) {
  console.error('File not found:', p);
  process.exit(1);
}

const buf = fs.readFileSync(p);
const base64 = buf.toString('base64');
let mimeType = 'image/jpeg';
if (p.toLowerCase().endsWith('.png')) mimeType = 'image/png';
if (p.toLowerCase().endsWith('.webp')) mimeType = 'image/webp';

const url = `${base}/api/predict-image`;
let res;
try {
  res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: base64, mimeType }),
  });
} catch (e) {
  console.error(`POST ${url} failed (is the backend running?)`);
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

const raw = await res.text();
let parsed;
try {
  parsed = JSON.parse(raw);
} catch {
  console.error('Non-JSON body:', raw.slice(0, 600));
  process.exit(1);
}

console.log(`HTTP ${res.status}`);
console.log('--- Insight fields ---');
console.log('label:', parsed.label);
console.log('displayLabel:', parsed.displayLabel);
console.log('confidence:', parsed.confidence);
console.log('fakeProbability:', parsed.fakeProbability);
console.log('realProbability:', parsed.realProbability);
console.log('summary:', parsed.summary);
console.log('reasoning:', parsed.reasoning);
console.log('detectedArtifacts:', parsed.detectedArtifacts);
console.log('recommendation:', parsed.recommendation);
console.log('provider:', parsed.provider);
console.log('processingTimeMs:', parsed.processingTimeMs);
console.log('--- Full JSON ---');
console.log(JSON.stringify(parsed, null, 2));
process.exit(res.ok ? 0 : 1);
