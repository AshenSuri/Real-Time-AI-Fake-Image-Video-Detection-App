/**
 * Extracts JPEG frame thumbnails at given timestamps (native: expo-video-thumbnails).
 */

import * as FileSystem from 'expo-file-system/legacy';
import { extractLimitedFrames } from '../../services/extractLimitedFrames';
import { probeVideoDurationMs } from '../../utils/probeVideoDurationMs';
import { computeIntervalSamplingTimestamps } from '../../utils/videoFramePlan';
import type { VideoSamplingConfig } from './types';
import { DEFAULT_VIDEO_SAMPLING } from './types';

export type FrameExtractionResult = {
  durationMs: number;
  frames: { uri: string; timestampMs: number }[];
  sampleTimestampsMs: number[];
};

function thinTimestampsByMinGap(timestampsMs: number[], minGapMs: number): number[] {
  const sorted = [...new Set(timestampsMs)].sort((a, b) => a - b);
  if (!sorted.length) return sorted;
  const out: number[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]! - out[out.length - 1]! >= minGapMs) out.push(sorted[i]!);
  }
  const last = sorted[sorted.length - 1]!;
  if (out[out.length - 1] !== last) out.push(last);
  return [...new Set(out)].sort((a, b) => a - b);
}

function downsampleToMaxCount(timestampsMs: number[], max: number): number[] {
  if (timestampsMs.length <= max) return timestampsMs;
  const sorted = [...new Set(timestampsMs)].sort((a, b) => a - b);
  const out: number[] = [];
  for (let k = 0; k < max; k++) {
    const idx = Math.round((k / Math.max(max - 1, 1)) * (sorted.length - 1));
    out.push(sorted[Math.min(Math.max(0, idx), sorted.length - 1)]!);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

/**
 * Probes duration, interval-based timestamps, applies {@link VideoSamplingConfig}, extracts thumbnails.
 * Caller should delete frame URIs with {@link deleteFrameFiles} when done.
 */
export async function extractVideoFramesForAnalysis(
  videoUri: string,
  sampling?: Partial<VideoSamplingConfig>,
): Promise<FrameExtractionResult> {
  const probed = await probeVideoDurationMs(videoUri);
  const durationMs = typeof probed === 'number' && probed > 0 ? probed : 10_000;
  const maxFrames = sampling?.maxFrames ?? DEFAULT_VIDEO_SAMPLING.maxFrames;
  const minIntervalMs = sampling?.minIntervalMs ?? DEFAULT_VIDEO_SAMPLING.minIntervalMs;

  let sampleTimestampsMs = computeIntervalSamplingTimestamps(durationMs);
  sampleTimestampsMs = thinTimestampsByMinGap(sampleTimestampsMs, minIntervalMs);
  sampleTimestampsMs = downsampleToMaxCount(sampleTimestampsMs, maxFrames);

  const frames = await extractLimitedFrames(videoUri, sampleTimestampsMs);
  return { durationMs, frames, sampleTimestampsMs };
}

/** Best-effort cleanup of temporary thumbnail files. */
export async function deleteFrameFiles(uris: (string | null | undefined)[]): Promise<void> {
  for (const u of uris) {
    if (!u || typeof u !== 'string') continue;
    if (u.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        /* ignore */
      }
      continue;
    }
    try {
      await FileSystem.deleteAsync(u, { idempotent: true });
    } catch {
      /* ignore */
    }
  }
}
