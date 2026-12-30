import type { WorkerEnv } from "./env";

export const MAX_JSON_BODY_BYTES = 48_000;

export function buildCorsHeaders(
  request: Request,
  env: WorkerEnv
): Record<string, string> {
  const configured = (env.ALLOWED_ORIGINS ?? "*").trim();
  const requestOrigin = request.headers.get("Origin");

  let allowOrigin = "*";
  if (configured !== "*") {
    const allowedList = configured
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (requestOrigin && allowedList.includes(requestOrigin)) {
      allowOrigin = requestOrigin;
    } else if (allowedList.length > 0) {
      allowOrigin = allowedList[0];
    }
  }

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Radar-App-Token, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function jsonResponse(
  body: unknown,
  init: {
    status?: number;
    request: Request;
    env: WorkerEnv;
    requestId: string;
    extraHeaders?: Record<string, string>;
  }
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Request-Id": init.requestId,
      ...buildCorsHeaders(init.request, init.env),
      ...(init.extraHeaders ?? {}),
    },
  });
}

/**
 * Constant-time token verification using SHA-256 + `crypto.subtle.timingSafeEqual`
 * (or constant-time byte compare when running in Node environments without CF's
 * non-standard `crypto.subtle.timingSafeEqual` extension).
 */
export async function verifySharedSecret(
  provided: string,
  expected: string
): Promise<boolean> {
  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);

  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBuffer, b: ArrayBuffer) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(providedHash, expectedHash);
  }

  const a = new Uint8Array(providedHash);
  const b = new Uint8Array(expectedHash);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Verifies the optional `APP_CLIENT_TOKEN` secret on protected routes.
 * When `APP_CLIENT_TOKEN` is configured in Worker secrets, callers must pass
 * a matching `X-Radar-App-Token` header.
 */
export async function requireAppToken(
  request: Request,
  env: WorkerEnv
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const expected = env.APP_CLIENT_TOKEN?.trim();
  if (!expected) {
    // Open during initial local testing if APP_CLIENT_TOKEN hasn't been set yet
    return { ok: true };
  }
  const provided = request.headers.get("X-Radar-App-Token")?.trim() ?? "";
  if (!provided) {
    return {
      ok: false,
      status: 401,
      error: "Missing X-Radar-App-Token header",
    };
  }
  const valid = await verifySharedSecret(provided, expected);
  if (!valid) {
    return {
      ok: false,
      status: 403,
      error: "Invalid X-Radar-App-Token",
    };
  }
  return { ok: true };
}

/**
 * Reads a bounded JSON request body so oversized payloads are rejected
 * before buffering in Worker memory.
 */
export async function readBoundedJson<T>(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<
  | { ok: true; data: T }
  | { ok: false; status: number; error: string }
> {
  const contentLength = Number.parseInt(
    request.headers.get("Content-Length") ?? "",
    10
  );
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `Payload too large (max ${maxBytes} bytes)`,
    };
  }

  const reader = request.body?.getReader();
  if (!reader) {
    return { ok: false, status: 400, error: "Empty request body" };
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => {});
      return {
        ok: false,
        status: 413,
        error: `Payload too large (max ${maxBytes} bytes)`,
      };
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder().decode(merged);
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: 400, error: "Malformed JSON body" };
  }
}
