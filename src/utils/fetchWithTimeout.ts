/**
 * Abortable fetch for slow vision / API routes.
 */

export async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export type FetchWithRetryOptions = {
  timeoutMs: number;
  retries?: number;
  retryDelayMs?: number;
};

/**
 * Retries on network failure or 502/503/504. Does not retry 4xx (except 408).
 */
export async function fetchWithTimeoutRetry(
  input: string,
  init: RequestInit,
  options: FetchWithRetryOptions,
): Promise<Response> {
  const retries = options.retries ?? 2;
  const delay = options.retryDelayMs ?? 800;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchWithTimeout(input, init, options.timeoutMs);
      if (
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504 ||
        res.status === 408
      ) {
        lastError = new Error(`HTTP ${res.status}`);
        if (attempt < retries) await sleep(delay * (attempt + 1));
        continue;
      }
      return res;
    } catch (e) {
      lastError = e;
      if (attempt < retries) await sleep(delay * (attempt + 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
