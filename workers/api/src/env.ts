/**
 * Minimal structural typing for optional Phase-2 Cloudflare D1 / KV bindings.
 * Once `cf` generates project types locally, this shape stays 100% compatible
 * with the generated `Env` without requiring `@cloudflare/workers-types` at runtime.
 */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface WorkerEnv {
  /** Encrypted secret: Google AI Studio / Gemini API key */
  GEMINI_API_KEY?: string;
  /** Encrypted secret: shared app token sent via `X-Radar-App-Token` */
  APP_CLIENT_TOKEN?: string;
  /** Optional model override (default: `gemini-3.5-flash-lite`) */
  GEMINI_MODEL?: string;
  /** Optional CORS allowlist (comma-separated origins, or `*`) */
  ALLOWED_ORIGINS?: string;
  /** Optional Phase-2 Cloudflare D1 binding for user sync & social sharing */
  DB?: D1DatabaseLike;
  /** Optional Phase-2 Cloudflare KV binding for rate-limiting / short-lived share links */
  CACHE_KV?: KVNamespaceLike;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}
