import type { WorkerEnv, WorkerExecutionContext } from "./env";
import { handleHealth } from "./routes/health";
import { handleProfileRoutes } from "./routes/profiles";
import { handleSocialRoutes } from "./routes/social";
import { handleTunerBatch } from "./routes/tuner";
import { buildCorsHeaders, jsonResponse } from "./security";

export interface WorkerDeps {
  fetchImpl?: typeof fetch;
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  _ctx?: WorkerExecutionContext,
  deps?: WorkerDeps
): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...buildCorsHeaders(request, env),
        "X-Request-Id": requestId,
      },
    });
  }

  try {
    if (request.method === "GET" && (path === "/health" || path === "/v1/health")) {
      return handleHealth(request, env, requestId);
    }

    if (request.method === "POST" && path === "/v1/tuner/batch") {
      return await handleTunerBatch(
        request,
        env,
        requestId,
        deps?.fetchImpl ?? fetch
      );
    }

    if (path === "/v1/profile" || path.startsWith("/v1/profile/")) {
      return await handleProfileRoutes(request, env, requestId);
    }

    if (path === "/v1/social" || path.startsWith("/v1/social/")) {
      return await handleSocialRoutes(request, env, requestId);
    }

    return jsonResponse(
      { error: "Not found", path, requestId },
      { status: 404, request, env, requestId }
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "unhandled worker error",
        requestId,
        method: request.method,
        path,
        error: error instanceof Error ? error.message : String(error),
      })
    );
    return jsonResponse(
      { error: "Internal server error", requestId },
      { status: 500, request, env, requestId }
    );
  }
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> {
    return handleRequest(request, env, ctx);
  },
};
