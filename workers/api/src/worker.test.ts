import assert from "node:assert/strict";
import test from "node:test";
import type { WorkerEnv } from "./env";
import { handleRequest } from "./index";

test("GET /health reports configured features without leaking secrets", async () => {
  const env: WorkerEnv = {
    GEMINI_API_KEY: "secret-gemini-key",
    APP_CLIENT_TOKEN: "secret-app-token",
  };

  const res = await handleRequest(
    new Request("https://api.example.com/health", { method: "GET" }),
    env
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    ok: boolean;
    features: {
      tuner: boolean;
      appTokenAuth: boolean;
      profileSync: boolean;
      socialSharing: boolean;
    };
  };
  assert.equal(body.ok, true);
  assert.equal(body.features.tuner, true);
  assert.equal(body.features.appTokenAuth, true);
  assert.equal(body.features.profileSync, false);
  assert.equal(body.features.socialSharing, false);
  assert.ok(!JSON.stringify(body).includes("secret-"));
});

test("POST /v1/tuner/batch enforces X-Radar-App-Token when configured", async () => {
  const env: WorkerEnv = {
    GEMINI_API_KEY: "test-key",
    APP_CLIENT_TOKEN: "expected-token-123",
  };

  const missingTokenRes = await handleRequest(
    new Request("https://api.example.com/v1/tuner/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roundIndex: 0, mode: "affinity" }),
    }),
    env
  );
  assert.equal(missingTokenRes.status, 401);

  const wrongTokenRes = await handleRequest(
    new Request("https://api.example.com/v1/tuner/batch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Radar-App-Token": "wrong-token",
      },
      body: JSON.stringify({ roundIndex: 0, mode: "affinity" }),
    }),
    env
  );
  assert.equal(wrongTokenRes.status, 403);
});

test("POST /v1/tuner/batch forwards structured request to Gemini and returns parsed JSON", async () => {
  const env: WorkerEnv = {
    GEMINI_API_KEY: "server-side-key",
    APP_CLIENT_TOKEN: "valid-token",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
  };

  let capturedUrl = "";
  let capturedApiKeyHeader = "";
  let capturedBody = "";

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    const headers = new Headers(init?.headers);
    capturedApiKeyHeader = headers.get("x-goog-api-key") ?? "";
    capturedBody = typeof init?.body === "string" ? init.body : "";

    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    roundFocus: "Post-punk y clubbing británico",
                    normalizedSeedArtists: [],
                    suggestions: [
                      {
                        name: "Fontaines D.C.",
                        reason: "Post-punk intenso en directo",
                        tags: ["post-punk", "indie-rock"],
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const res = await handleRequest(
    new Request("https://api.example.com/v1/tuner/batch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Radar-App-Token": "valid-token",
      },
      body: JSON.stringify({
        roundIndex: 1,
        mode: "affinity",
        selectedSeeds: ["post-punk"],
        ratedArtists: [
          { name: "Overmono", status: "idol", tags: ["uk-garage", "electronic"] },
        ],
      }),
    }),
    env,
    undefined,
    { fetchImpl: mockFetch }
  );

  assert.equal(res.status, 200);
  assert.ok(capturedUrl.includes("gemini-3.5-flash-lite:generateContent"));
  assert.equal(capturedApiKeyHeader, "server-side-key");
  assert.ok(capturedBody.includes("Overmono"));

  const payload = (await res.json()) as {
    roundFocus: string;
    suggestions: Array<{ name: string; tags: string[] }>;
  };
  assert.equal(payload.roundFocus, "Post-punk y clubbing británico");
  assert.equal(payload.suggestions.length, 1);
  assert.equal(payload.suggestions[0].name, "Fontaines D.C.");
});

test("POST /v1/tuner/batch rejects oversized bodies with HTTP 413", async () => {
  const env: WorkerEnv = {
    GEMINI_API_KEY: "server-side-key",
  };
  const hugeBody = JSON.stringify({ data: "x".repeat(60_000) });

  const res = await handleRequest(
    new Request("https://api.example.com/v1/tuner/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: hugeBody,
    }),
    env
  );
  assert.equal(res.status, 413);
});

test("Phase-2 /v1/profile and /v1/social routes return 501 Not Implemented with token check", async () => {
  const env: WorkerEnv = {
    APP_CLIENT_TOKEN: "valid-token",
  };

  const socialRes = await handleRequest(
    new Request("https://api.example.com/v1/social/radars/share", {
      method: "POST",
      headers: { "X-Radar-App-Token": "valid-token" },
    }),
    env
  );
  assert.equal(socialRes.status, 501);

  const profileRes = await handleRequest(
    new Request("https://api.example.com/v1/profile/snapshot", {
      method: "GET",
      headers: { "X-Radar-App-Token": "valid-token" },
    }),
    env
  );
  assert.equal(profileRes.status, 501);
});

test("POST /v1/tuner/batch falls back to backup Gemini model on HTTP 503", async () => {
  const env: WorkerEnv = {
    GEMINI_API_KEY: "server-side-key",
    APP_CLIENT_TOKEN: "valid-token",
    GEMINI_MODEL: "gemini-3.5-flash-lite",
  };
  const calledModels: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    const match = url.match(/models\/([^:]+):generateContent/);
    const model = match?.[1] ?? "unknown";
    calledModels.push(model);
    if (model === "gemini-3.5-flash-lite") {
      return new Response(
        JSON.stringify({
          error: { code: 503, message: "The model is overloaded." },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    roundFocus: "Backup model hit",
                    suggestions: [
                      {
                        name: "Joy Orbison",
                        reason: "UK bass y club afín",
                        tags: ["uk-garage", "electronic"],
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const res = await handleRequest(
    new Request("https://api.example.com/v1/tuner/batch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Radar-App-Token": "valid-token",
      },
      body: JSON.stringify({ roundIndex: 0, mode: "affinity" }),
    }),
    env,
    undefined,
    { fetchImpl: mockFetch }
  );

  assert.equal(res.status, 200);
  assert.deepEqual(calledModels, ["gemini-3.5-flash-lite", "gemini-3.8-flash"]);
  const body = (await res.json()) as { model: string; suggestions: unknown[] };
  assert.equal(body.model, "gemini-3.8-flash");
  assert.equal(body.suggestions.length, 1);
});
