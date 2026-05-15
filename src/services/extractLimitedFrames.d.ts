export function extractLimitedFrames(
  videoUri: string,
  timestampsMs: number[],
): Promise<{ uri: string; timestampMs: number }[]>;
