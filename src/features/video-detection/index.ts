/**
 * Video authenticity feature — screens, services, types.
 */

export * from './types';
export { computeAdaptiveSampleTimestamps } from './videoSampling';
export { extractVideoFramesForAnalysis, deleteFrameFiles } from './frameExtractionService';
export { aggregateVideoFrameResults } from './videoAggregationService';
export { processVideoDetection } from './videoProcessingService';
export { useVideoDetection } from './useVideoDetection';
export { VideoDetectionScreen } from './VideoDetectionScreen';
