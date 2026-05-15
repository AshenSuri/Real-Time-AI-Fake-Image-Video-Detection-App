/**
 * Video forensic preprocessing — OpenCV-style metrics implemented in TypeScript
 * (Expo-friendly: no native OpenCV). Uses luminance grids, block-shift search, Laplacian variance.
 *
 * Limitations are surfaced to the server/UI; never claim these metrics are ground truth.
 */

import jpeg from 'jpeg-js';
import { Buffer } from 'buffer';
import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import {
  HYBRID_FORENSIC_PIPELINE_VERSION,
  type ClientForensicVideoSummary,
} from './hybridForensicTypes';

const CV_RESIZE_WIDTH = 112;
const GRID = 48;
const SHIFT_RANGE = 2;

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

function mean(arr: number[]): number {
  if (!arr.length) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}

function stdev(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  let s = 0;
  for (const v of arr) s += (v - m) ** 2;
  return Math.sqrt(s / (arr.length - 1));
}

/** Box downsample to GRID x GRID luminance 0–255 */
function toLumaGrid(rgba: Uint8Array, w: number, h: number): Float32Array {
  const out = new Float32Array(GRID * GRID);
  const sx = w / GRID;
  const sy = h / GRID;
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      const x0 = Math.floor(gx * sx);
      const y0 = Math.floor(gy * sy);
      const x1 = Math.min(w - 1, Math.ceil((gx + 1) * sx) - 1);
      const y1 = Math.min(h - 1, Math.ceil((gy + 1) * sy) - 1);
      let acc = 0;
      let cnt = 0;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = (y * w + x) * 4;
          const R = rgba[i] ?? 0;
          const G = rgba[i + 1] ?? 0;
          const B = rgba[i + 2] ?? 0;
          acc += 0.299 * R + 0.587 * G + 0.114 * B;
          cnt++;
        }
      }
      out[gy * GRID + gx] = cnt ? acc / cnt : 0;
    }
  }
  return out;
}

function shiftedMad(a: Float32Array, b: Float32Array, dx: number, dy: number): number {
  let s = 0;
  let c = 0;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const x2 = x + dx;
      const y2 = y + dy;
      if (x2 < 0 || x2 >= GRID || y2 < 0 || y2 >= GRID) continue;
      const i = y * GRID + x;
      const j = y2 * GRID + x2;
      s += Math.abs(a[i]! - b[j]!);
      c++;
    }
  }
  return c ? s / c : 255;
}

function bestShiftMagnitude(a: Float32Array, b: Float32Array): { mad: number; mag: number } {
  let bestMad = 1e9;
  let bestDx = 0;
  let bestDy = 0;
  for (let dy = -SHIFT_RANGE; dy <= SHIFT_RANGE; dy++) {
    for (let dx = -SHIFT_RANGE; dx <= SHIFT_RANGE; dx++) {
      const mad = shiftedMad(a, b, dx, dy);
      if (mad < bestMad) {
        bestMad = mad;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  const mag = Math.sqrt(bestDx * bestDx + bestDy * bestDy);
  return { mad: bestMad, mag };
}

function centralRoiMeans(frames: Float32Array[]): number[] {
  const cx0 = Math.floor(GRID * 0.35);
  const cx1 = Math.floor(GRID * 0.65);
  const cy0 = Math.floor(GRID * 0.2);
  const cy1 = Math.floor(GRID * 0.62);
  const out: number[] = [];
  for (const g of frames) {
    let s = 0;
    let c = 0;
    for (let y = cy0; y <= cy1; y++) {
      for (let x = cx0; x <= cx1; x++) {
        s += g[y * GRID + x]!;
        c++;
      }
    }
    out.push(c ? s / c : 127);
  }
  return out;
}

function laplacianVariance(g: Float32Array): number {
  let s = 0;
  let c = 0;
  for (let y = 1; y < GRID - 1; y++) {
    for (let x = 1; x < GRID - 1; x++) {
      const i = y * GRID + x;
      const v =
        -4 * g[i]! +
        (g[i - 1]! + g[i + 1]! + g[i - GRID]! + g[i + GRID]!);
      s += v * v;
      c++;
    }
  }
  return c ? s / c : 0;
}

function histogramFlatness(g: Float32Array): number {
  const bins = new Array(16).fill(0);
  for (let i = 0; i < g.length; i++) {
    const t = Math.floor((g[i]! / 256) * 16);
    bins[Math.min(15, Math.max(0, t))]!++;
  }
  const total = g.length || 1;
  let mx = 0;
  for (const b of bins) mx = Math.max(mx, b);
  return 1 - mx / total;
}

function verticalBandColumnJitter(a: Float32Array, b: Float32Array): number {
  const x0 = Math.floor(GRID * 0.4);
  const x1 = Math.floor(GRID * 0.6);
  const diffs: number[] = [];
  for (let x = x0; x <= x1; x++) {
    let ma = 0;
    let mb = 0;
    for (let y = 0; y < GRID; y++) {
      ma += a[y * GRID + x]!;
      mb += b[y * GRID + x]!;
    }
    ma /= GRID;
    mb /= GRID;
    diffs.push(Math.abs(ma - mb));
  }
  return mean(diffs);
}

function pairVectorSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i]! / 255;
    const vb = b[i]! / 255;
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  if (na < 1e-6 || nb < 1e-6) return 0.5;
  return clamp01(dot / (Math.sqrt(na) * Math.sqrt(nb)));
}

async function uriToLumaGrid(uri: string): Promise<Float32Array | null> {
  try {
    const { uri: small } = await manipulateAsync(uri, [{ resize: { width: CV_RESIZE_WIDTH } }], {
      compress: 0.78,
      format: SaveFormat.JPEG,
    });
    const b64 = await FileSystem.readAsStringAsync(small, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const raw = Buffer.from(b64, 'base64');
    const decoded = jpeg.decode(raw, { useTArray: true });
    if (!decoded?.data || decoded.width < 8 || decoded.height < 8) return null;
    return toLumaGrid(decoded.data, decoded.width, decoded.height);
  } catch {
    return null;
  }
}

/**
 * Runs temporal / motion / ROI / optical proxies on ordered frame file URIs.
 */
export async function runVideoForensicPreprocessor(
  framesChronological: { uri: string; timestampMs: number; slotIndex: number }[],
): Promise<ClientForensicVideoSummary> {
  const limitations: string[] = [
    'On-device metrics approximate OpenCV-style forensics (block-shift, Laplacian); not pixel-perfect optical flow.',
    'No MediaPipe face mesh — central ROI used as a weak proxy for face stability.',
    'Heavy compression, stabilization, and cinematic grading can skew heuristics.',
  ];

  const sorted = [...framesChronological].sort((a, b) => a.timestampMs - b.timestampMs);
  if (sorted.length < 2) {
    return {
      v: HYBRID_FORENSIC_PIPELINE_VERSION,
      framesAnalyzed: sorted.length,
      temporalCoherence01: 0.5,
      opticalFlowMagMean: 0,
      opticalFlowMagStd: 0,
      centralStability01: 0.5,
      edgeStability01: 0.5,
      laplacianNoise01: 0.5,
      compressionHistogram01: 0.5,
      pairSimilarity01: 0.5,
      verticalBandJitterRisk01: 0.5,
      limitations: [...limitations, 'Too few frames for temporal forensics.'],
    };
  }

  const grids: Float32Array[] = [];
  let skipped = 0;
  for (const f of sorted) {
    const g = await uriToLumaGrid(f.uri);
    if (g) grids.push(g);
    else skipped++;
  }

  if (skipped) {
    limitations.push(`${skipped} frame(s) could not be decoded after resize.`);
  }

  if (grids.length < 2) {
    return {
      v: HYBRID_FORENSIC_PIPELINE_VERSION,
      framesAnalyzed: grids.length,
      temporalCoherence01: 0.45,
      opticalFlowMagMean: 0,
      opticalFlowMagStd: 0,
      centralStability01: 0.45,
      edgeStability01: 0.45,
      laplacianNoise01: 0.45,
      compressionHistogram01: 0.45,
      pairSimilarity01: 0.45,
      verticalBandJitterRisk01: 0.55,
      limitations,
    };
  }

  const mads: number[] = [];
  const mags: number[] = [];
  const sims: number[] = [];
  const jitters: number[] = [];
  for (let i = 1; i < grids.length; i++) {
    const a = grids[i - 1]!;
    const b = grids[i]!;
    const { mad, mag } = bestShiftMagnitude(a, b);
    mads.push(mad);
    mags.push(mag);
    sims.push(pairVectorSimilarity(a, b));
    jitters.push(verticalBandColumnJitter(a, b));
  }

  const temporalCoherence01 = clamp01(mean(mads.map((mad) => 1 - Math.min(1, mad / 85))));
  const pairSimilarity01 = clamp01(mean(sims));
  const opticalFlowMagMean = mean(mags);
  const opticalFlowMagStd = stdev(mags);

  const roiMeans = centralRoiMeans(grids);
  const roiStd = stdev(roiMeans);
  const centralStability01 = clamp01(1 - Math.min(1, roiStd / 22));

  const lapVars = grids.map(laplacianVariance);
  const lapMean = mean(lapVars);
  const laplacianNoise01 = clamp01(Math.log1p(lapMean) / Math.log1p(800));

  const histScores = grids.map(histogramFlatness);
  const compressionHistogram01 = clamp01(mean(histScores));

  const edgeEnergies = lapVars.map((v) => Math.sqrt(v));
  const edgeStability01 = clamp01(1 - Math.min(1, stdev(edgeEnergies) / (mean(edgeEnergies) + 1e-3)));

  const verticalBandJitterRisk01 = clamp01(mean(jitters.map((j) => Math.min(1, j / 28))));

  return {
    v: HYBRID_FORENSIC_PIPELINE_VERSION,
    framesAnalyzed: grids.length,
    temporalCoherence01,
    opticalFlowMagMean,
    opticalFlowMagStd,
    centralStability01,
    edgeStability01,
    laplacianNoise01,
    compressionHistogram01,
    pairSimilarity01,
    verticalBandJitterRisk01,
    limitations: limitations.slice(0, 10),
  };
}
