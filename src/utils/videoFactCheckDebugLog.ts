/**
 * Structured debug logs for the video fact-check pipeline.
 * Off by default in dev; set `EXPO_PUBLIC_DEBUG_VIDEO_FACT_CHECK=1` to enable.
 */

import { isExpoDevVerboseMediaDebug } from './expoDevVerboseMedia';

const PREFIX = '[VideoFactCheck]';

export type VideoFactCheckLogPayload =
  | { phase: string; durationMs?: number; [key: string]: unknown }
  | Record<string, unknown>;

export function logVideoFactCheck(phase: string, payload?: Omit<VideoFactCheckLogPayload, 'phase'>): void {
  if (!isExpoDevVerboseMediaDebug()) return;
  try {
    const rest = payload && typeof payload === 'object' ? payload : {};
    const line =
      typeof rest === 'object' && Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest)}` : '';
    console.log(PREFIX, phase, line);
  } catch {
    console.log(PREFIX, phase);
  }
}
