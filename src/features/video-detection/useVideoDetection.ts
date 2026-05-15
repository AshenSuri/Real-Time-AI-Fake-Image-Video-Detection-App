/**
 * Stateful controller for the video authenticity pipeline (cancel, progress, result).
 */

import { useCallback, useRef, useState } from 'react';
import type { ImageClassificationResult } from '../../detection/DetectionEngineInterface';
import { finalizeImageClassification } from '../../detection/classificationUtils';
import { predictVideoFrameFromLocalUri } from '../../services/backendApiService';
import { getResolvedApiBaseUrl } from '../../config/apiBaseUrl';
import { processVideoDetection } from './videoProcessingService';
import type { VideoDetectionAggregate, VideoProcessingProgress } from './types';

export type UseVideoDetectionState = {
  progress: VideoProcessingProgress | null;
  result: VideoDetectionAggregate | null;
  error: string | null;
  busy: boolean;
};

export type UseVideoDetectionParams = {
  classifyFrame: (uri: string) => Promise<ImageClassificationResult>;
  /** TFLite / simulation only — runs before optional backend refine. */
  classifyLocalOnly: (uri: string) => Promise<ImageClassificationResult>;
  /** When true and API base is set, every frame calls `/api/predict-video-frame` after local (cloud drives verdict). */
  enableVideoFrameRefine?: boolean;
  /** Prefer POST `/api/predict-video` when API base URL is configured (default true). */
  preferCloudBatchVideo?: boolean;
  /** If batch fails, fall back to per-frame hybrid (default true). */
  fallbackToHybridOnBatchError?: boolean;
};

export function useVideoDetection(params: UseVideoDetectionParams) {
  const {
    classifyFrame,
    classifyLocalOnly,
    enableVideoFrameRefine = true,
    preferCloudBatchVideo = true,
    fallbackToHybridOnBatchError = true,
  } = params;
  const abortRef = useRef<AbortController | null>(null);
  const [state, setState] = useState<UseVideoDetectionState>({
    progress: null,
    result: null,
    error: null,
    busy: false,
  });

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setState((s) => ({ ...s, busy: false, progress: null }));
  }, []);

  const run = useCallback(
    async (videoUri: string) => {
      abortRef.current?.abort();
      abortRef.current = new AbortController();
      const signal = abortRef.current.signal;

      setState({
        progress: { stage: 'prepare', current: 0, total: 1, message: 'Preparing video…' },
        result: null,
        error: null,
        busy: true,
      });

      const hasApi = Boolean(getResolvedApiBaseUrl());
      const refineVideoFrameWithBackend =
        enableVideoFrameRefine && hasApi
          ? async (localFrameUri: string) => finalizeImageClassification(await predictVideoFrameFromLocalUri(localFrameUri))
          : undefined;

      try {
        const aggregate = await processVideoDetection(videoUri, {
          classifyFrame,
          classifyLocalOnly,
          refineVideoFrameWithBackend,
          persistVideoSession: true,
          preferCloudBatchVideo,
          fallbackToHybridOnBatchError,
          signal,
          onProgress: (p) => {
            if (!signal.aborted) setState((s) => ({ ...s, progress: p }));
          },
        });
        if (!signal.aborted) {
          setState({
            progress: {
              stage: 'done',
              current: aggregate.total_frames_analyzed,
              total: aggregate.total_frames_analyzed,
              message: 'Analysis complete.',
            },
            result: aggregate,
            error: null,
            busy: false,
          });
        }
        return aggregate;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === 'ABORTED') {
          setState({ progress: null, result: null, error: null, busy: false });
          return null;
        }
        setState({ progress: null, result: null, error: msg, busy: false });
        throw e;
      } finally {
        abortRef.current = null;
      }
    },
    [classifyFrame, classifyLocalOnly, enableVideoFrameRefine, preferCloudBatchVideo, fallbackToHybridOnBatchError],
  );

  const reset = useCallback(() => {
    cancel();
    setState({ progress: null, result: null, error: null, busy: false });
  }, [cancel]);

  return { ...state, run, cancel, reset };
}
