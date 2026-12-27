export const RADAR_BOT_USER_AGENT =
  'RadarConciertosBot/1.0 (+https://github.com/danibasauri/radar-conciertos)';

export interface ServerFetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  /** Per-attempt timeout in milliseconds (default 10s; Skiddle uses ~5s). */
  timeoutMs?: number;
  /** Maximum retry count for transient 429 / 5xx / timeout / network errors (default 2). */
  maxRetries?: number;
  /** Base backoff delay in ms (default 800ms). */
  baseBackoffMs?: number;
  /** Cap backoff delay in ms (default 8000ms). */
  maxBackoffMs?: number;
  /** Custom User-Agent override (defaults to stable RADAR_BOT_USER_AGENT). */
  userAgent?: string;
}

const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 405, 410, 422]);

export function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  const seconds = Number.parseFloat(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

function computeBackoffWithJitterMs(
  attempt: number,
  baseMs: number,
  maxMs: number,
  retryAfterMs: number | null
): number {
  if (retryAfterMs !== null) {
    return Math.min(Math.max(retryAfterMs, 250), Math.max(maxMs, retryAfterMs));
  }
  const exp = Math.min(maxMs, baseMs * Math.pow(2, attempt));
  const jitter = Math.round(exp * (0.2 + Math.random() * 0.3));
  return Math.min(maxMs, exp + jitter);
}

function isRetryableStatus(status: number): boolean {
  if (NON_RETRYABLE_STATUSES.has(status)) return false;
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

/**
 * Polite server-side HTTP client shared by pipeline sources:
 * - Always sends a stable User-Agent.
 * - Uses per-attempt AbortController timeouts.
 * - Exponential backoff with jitter ONLY on 429 / 5xx / timeout / network errors,
 *   respecting Retry-After. Never retries 400 / 401 / 403 / 404.
 */
export async function fetchWithRetry(
  url: string,
  options?: ServerFetchOptions
): Promise<Response> {
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const maxRetries = options?.maxRetries ?? 2;
  const baseBackoffMs = options?.baseBackoffMs ?? 800;
  const maxBackoffMs = options?.maxBackoffMs ?? 8_000;
  const userAgent = options?.userAgent ?? RADAR_BOT_USER_AGENT;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: options?.method ?? 'GET',
        headers: {
          'User-Agent': userAgent,
          ...(options?.headers ?? {}),
        },
        body: options?.body,
        signal: controller.signal,
      });

      if (response.ok || !isRetryableStatus(response.status) || attempt === maxRetries) {
        return response;
      }

      const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
      // Drain body to avoid leaking sockets before retrying
      await response.text().catch(() => {});
      const delayMs = computeBackoffWithJitterMs(
        attempt,
        baseBackoffMs,
        maxBackoffMs,
        retryAfterMs
      );
      await sleep(delayMs);
    } catch (error) {
      lastError = error;
      if (attempt === maxRetries) {
        throw error;
      }
      const delayMs = computeBackoffWithJitterMs(
        attempt,
        baseBackoffMs,
        maxBackoffMs,
        null
      );
      await sleep(delayMs);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`HTTP request failed for ${url}`);
}

/**
 * Simple sequential runner for rate-limited APIs (e.g. Skiddle) that guarantees
 * strictly 1 request in flight at a time with a polite pause between calls.
 */
export async function runSequentially<TInput, TOutput>(
  items: TInput[],
  delayMs: number,
  worker: (item: TInput, index: number) => Promise<TOutput>
): Promise<TOutput[]> {
  const results: TOutput[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (i > 0 && delayMs > 0) {
      await sleep(delayMs);
    }
    results.push(await worker(items[i], i));
  }
  return results;
}
