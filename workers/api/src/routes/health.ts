import type { WorkerEnv } from "../env";
import { jsonResponse } from "../security";

export function handleHealth(
  request: Request,
  env: WorkerEnv,
  requestId: string
): Response {
  return jsonResponse(
    {
      ok: true,
      service: "radar-conciertos-api",
      version: "0.1.0",
      features: {
        tuner: Boolean(env.GEMINI_API_KEY?.trim()),
        appTokenAuth: Boolean(env.APP_CLIENT_TOKEN?.trim()),
        profileSync: Boolean(env.DB),
        socialSharing: Boolean(env.DB),
      },
      timestamp: new Date().toISOString(),
    },
    { status: 200, request, env, requestId }
  );
}
