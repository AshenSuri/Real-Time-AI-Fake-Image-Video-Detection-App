/**
 * Five evenly spaced thumbnail samples at 10%, 30%, 50%, 70%, 90% of duration.
 * If duration is unknown, uses fixed millisecond anchors. Screening is probabilistic — sampling is not exhaustive.
 */

import * as Crypto from 'expo-crypto';
import { extractLimitedFrames } from '../../../services/extractLimitedFrames';
import { probeVideoDurationMs } from '../../../utils/probeVideoDurationMs';

const FIVE_PERCENTILES = [0.1, 0.3, 0.5, 0.7, 0.9] as const;
const FALLBACK_TIMESTAMPS_MS = [1000, 3000, 5000, 7000, 9000] as const;
const MIN_FRAMES_REQUIRED = 2;
/** Whole extract+probe pipeline budget (thumbnail loop + duration probe). */
const EXTRACTION_PIPELINE_TIMEOUT_MS = 95_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`VIDEO_EXTRACT_TIMEOUT|${label}`)), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export type ScreeningFrameSlot = {
  uri: string;
  timestampMs: number;
  /** Chronological slot 0..4 (10% → 90%). */
  slotIndex: number;
};

/** @deprecated name kept for callers — pack holds five screening slots. */
export type FiveFrameExtractionResult = {
  videoId: string;
  durationMs: number;
  extractedFrames: ScreeningFrameSlot[];
  /** Same frames as {@link extractedFrames} in chronological order for cloud batch. */
  selectedFrames: ScreeningFrameSlot[];
};

async function newVideoId(): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(16);
  const b = [...bytes];
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function computeTimestampsFromDuration(durationMs: number): number[] {
  const d = Math.max(1, Math.floor(durationMs));
  return FIVE_PERCENTILES.map((p) => Math.min(d - 1, Math.max(0, Math.round(p * (d - 1)))));
}

export async function shuffleScreeningFrames<T>(items: T[]): Promise<T[]> {
  const a = [...items];
  const n = a.length;
  if (n < 2) return a;
  const bytes = await Crypto.getRandomBytesAsync(Math.max(n * 2, 16));
  for (let i = n - 1; i > 0; i--) {
    const hi = bytes[i % bytes.length] ?? 0;
    const lo = bytes[(i * 7 + 3) % bytes.length] ?? 0;
    const j = (hi * 256 + lo) % (i + 1);
    const t = a[i]!;
    a[i] = a[j]!;
    a[j] = t;
  }
  return a;
}

/**
 * Probes duration, extracts up to five thumbnails at 10/30/50/70/90%, preserves chronological order for API.
 * @throws If fewer than two frames could be extracted.
 */
export async function extractFiveScreeningFramesShuffled(videoUri: string): Promise<FiveFrameExtractionResult> {
  const videoId = await newVideoId();
  const probed = await withTimeout(probeVideoDurationMs(videoUri), 25_000, 'probe').catch(() => null);
  const durationMs =
    typeof probed === 'number' && Number.isFinite(probed) && probed > 250 ? Math.floor(probed) : 0;

  const timestampsMs =
    durationMs > 250 ? computeTimestampsFromDuration(durationMs) : [...FALLBACK_TIMESTAMPS_MS];

  const raw = await withTimeout(
    extractLimitedFrames(videoUri, timestampsMs),
    EXTRACTION_PIPELINE_TIMEOUT_MS,
    'frames',
  );
  const usable = raw.filter((f) => f.uri && typeof f.timestampMs === 'number');

  if (usable.length === 0) {
    throw new Error('VIDEO_SCREENING_NO_FRAMES');
  }
  if (usable.length < MIN_FRAMES_REQUIRED) {
    throw new Error(
      'VIDEO_SCREENING_EXTRACT_FAILED Could not extract enough frames from this video. Try MP4 (H.264 + AAC).',
    );
  }

  const extractedFrames: ScreeningFrameSlot[] = usable.slice(0, 5).map((f, slotIndex) => ({
    uri: f.uri,
    timestampMs: f.timestampMs,
    slotIndex,
  }));

  const selectedFrames = [...extractedFrames];

  return {
    videoId,
    durationMs:
      durationMs > 250 ? durationMs : Math.max(...extractedFrames.map((x) => x.timestampMs), 9000),
    extractedFrames,
    selectedFrames,
  };
}
