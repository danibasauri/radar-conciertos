import type { WorkerEnv } from "../env";
import { jsonResponse, requireAppToken } from "../security";

/**
 * Phase-2 placeholder routes for social Radar sharing & friend concert planning:
 * - Share a read-only Radar snapshot / link with friends (`POST /v1/social/radars/share`)
 * - Compare two Radars to find common high-affinity gigs (`POST /v1/social/radars/compare`)
 * - Coordinate who is going / interested in upcoming concerts (`PUT /v1/social/plans/:eventId`)
 */
export async function handleSocialRoutes(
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
      error: "Social radar sharing is not enabled yet (Phase 2: attach Cloudflare D1).",
      plannedEndpoints: [
        "POST /v1/social/radars/share",
        "GET /v1/social/radars/:shareCode",
        "POST /v1/social/radars/compare",
        "PUT /v1/social/plans/:eventId",
      ],
      dbConfigured: Boolean(env.DB),
      requestId,
    },
    { status: 501, request, env, requestId }
  );
}
