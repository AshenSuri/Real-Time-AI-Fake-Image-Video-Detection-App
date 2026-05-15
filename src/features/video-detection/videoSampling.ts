/**
 * Adaptive timestamp sampling aligned with production video analysis planner.
 */

import {
  targetFrameCountForDuration,
  computeTimelineTimestamps,
} from '../../utils/videoFramePlan';
import type { VideoSamplingConfig } from './types';
import { DEFAULT_VIDEO_SAMPLING } from './types';

/**
 * Timeline-aware timestamps: same strategy as fact-check `buildVideoAnalysisPlan`.
 *
 * @param durationMs Video duration in milliseconds (>0).
 * @param partial Overrides for maxFrames cap / minIntervalMs (min gap approximated in planner).
 */
export function computeAdaptiveSampleTimestamps(
  durationMs: number,
  partial?: Partial<VideoSamplingConfig>,
): number[] {
  const cfg = { ...DEFAULT_VIDEO_SAMPLING, ...partial };
  const cap = Math.min(30, Math.max(6, Math.floor(cfg.maxFrames)));
  const target = Math.min(cap, targetFrameCountForDuration(durationMs));
  let stamps = computeTimelineTimestamps(durationMs, target);

  const minGap = Math.max(80, Math.floor(cfg.minIntervalMs));
  if (minGap > 200 && stamps.length > 2) {
    const th: number[] = [];
    let prev = -Infinity;
    for (const t of stamps) {
      if (th.length === 0 || t - prev >= minGap || t >= stamps[stamps.length - 1]! - 50) {
        th.push(t);
        prev = t;
      }
    }
    stamps = th.length ? th : stamps;
  }

  return stamps.slice(0, cap);
}
