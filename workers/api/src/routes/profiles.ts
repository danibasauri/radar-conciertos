import type { WorkerEnv } from "../env";
import { jsonResponse, requireAppToken } from "../security";

/**
 * Phase-2 placeholder routes for cloud backup & multi-device taste sync.
 * Once `DB` (Cloudflare D1) is enabled in `cloudflare.config.ts` and
 * `migrations/0001_init.sql` is applied, these routes persist encrypted/signed
 * `PersistedUserOverrides` snapshots per user.
 */
export async function handleProfileRoutes(
  request: Request,
  env: WorkerEnv,
  requestId: string
): Promise<Response> {
  const auth = await requireAppToken(request, env);
  if (!auth.ok) {
    return jsonResponse(
      { error: auth.error, requestId },
      { status: auth.status, request, env, requestId }
    );
  }

  return jsonResponse(
    {
      error: "Profile cloud sync is not enabled yet (Phase 2: attach Cloudflare D1).",
      plannedEndpoints: [
        "GET /v1/profile/snapshot",
        "PUT /v1/profile/snapshot",
      ],
      dbConfigured: Boolean(env.DB),
      requestId,
    },
    { status: 501, request, env, requestId }
  );
}
