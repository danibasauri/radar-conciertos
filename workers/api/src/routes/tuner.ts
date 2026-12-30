import type { WorkerEnv } from "../env";
import { jsonResponse, readBoundedJson, requireAppToken } from "../security";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const FALLBACK_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-2.5-flash-lite",
];
const FALLBACK_HTTP_STATUSES = new Set([404, 429, 500, 502, 503, 504]);
const GEMINI_API_BASE =
  "https://generativelanguage.googleapis.com/v1beta/models";
const TARGET_SUGGESTIONS_COUNT = 6;
const MAX_KNOWN_NAMES = 90;
const GEMINI_TIMEOUT_MS = 15_000;

type TunerMode = "affinity" | "mixed" | "noise";
type ArtistStatus = "idol" | "love" | "like" | "neutral" | "muted";

interface IncomingOnboardingProfile {
  favoriteArtists?: unknown;
  favoriteFestivals?: unknown;
  dreamConcert?: unknown;
  selectedVibes?: unknown;
  dislikedStyles?: unknown;
}

interface IncomingRatedArtist {
  artistId?: unknown;
  name?: unknown;
  status?: unknown;
  tags?: unknown;
}

interface IncomingLiveIntentSignal {
  artistName?: unknown;
  intent?: unknown;
  city?: unknown;
  venueName?: unknown;
  distanceKm?: unknown;
  tags?: unknown;
}

interface IncomingRoundSummary {
  loveNames?: unknown;
  likeNames?: unknown;
  mutedNames?: unknown;
  neutralNames?: unknown;
}

interface IncomingTunerPayload {
  roundIndex?: unknown;
  mode?: unknown;
  selectedSeeds?: unknown;
  onboardingProfile?: IncomingOnboardingProfile;
  ratedArtists?: unknown;
  knownArtistNames?: unknown;
  liveIntentSignals?: unknown;
  recentRoundSummary?: IncomingRoundSummary;
}

interface SanitizedTunerRequest {
  roundIndex: number;
  mode: TunerMode;
  selectedSeeds: string[];
  onboardingProfile?: {
    favoriteArtists: string;
    favoriteFestivals: string;
    dreamConcert: string;
    selectedVibes: string[];
    dislikedStyles: string;
  };
  ratedArtists: Array<{
    name: string;
    status: ArtistStatus;
    tags: string[];
  }>;
  knownArtistNames: string[];
  liveIntentSignals: Array<{
    artistName: string;
    city?: string;
    venueName?: string;
    distanceKm?: number;
    tags: string[];
  }>;
  recentRoundSummary?: {
    loveNames: string[];
    likeNames: string[];
    mutedNames: string[];
    neutralNames: string[];
  };
}

const TUNER_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    roundFocus: { type: "STRING" },
    normalizedSeedArtists: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          tags: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
        },
        required: ["name", "tags"],
      },
    },
    suggestions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          reason: { type: "STRING" },
          positiveSignal: { type: "STRING" },
          negativeSignal: { type: "STRING" },
          suggestedBlockTag: { type: "STRING" },
          tags: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
        },
        required: ["name", "reason", "tags"],
      },
    },
  },
  required: ["suggestions"],
} as const;

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function cleanString(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function cleanStringList(
  value: unknown,
  maxItems: number,
  maxItemLen: number
): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const cleaned = cleanString(item, maxItemLen);
    if (cleaned) out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeTunerPayload(
  raw: IncomingTunerPayload
): SanitizedTunerRequest | null {
  if (!raw || typeof raw !== "object") return null;

  const modeRaw = raw.mode;
  const mode: TunerMode =
    modeRaw === "mixed" || modeRaw === "noise" ? modeRaw : "affinity";

  const roundIndexRaw =
    typeof raw.roundIndex === "number" && Number.isFinite(raw.roundIndex)
      ? Math.max(0, Math.min(50, Math.floor(raw.roundIndex)))
      : 0;

  const validStatuses = new Set<ArtistStatus>([
    "idol",
    "love",
    "like",
    "neutral",
    "muted",
  ]);
  const ratedArtists: SanitizedTunerRequest["ratedArtists"] = [];
  if (Array.isArray(raw.ratedArtists)) {
    for (const entry of raw.ratedArtists.slice(0, 120)) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as IncomingRatedArtist;
      const name = cleanString(item.name, 80);
      const status = item.status as ArtistStatus;
      if (!name || !validStatuses.has(status)) continue;
      ratedArtists.push({
        name,
        status,
        tags: cleanStringList(item.tags, 4, 32),
      });
    }
  }

  const liveIntentSignals: SanitizedTunerRequest["liveIntentSignals"] = [];
  if (Array.isArray(raw.liveIntentSignals)) {
    for (const entry of raw.liveIntentSignals.slice(0, 25)) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as IncomingLiveIntentSignal;
      const artistName = cleanString(item.artistName, 80);
      if (!artistName) continue;
      liveIntentSignals.push({
        artistName,
        city: cleanString(item.city, 48) || undefined,
        venueName: cleanString(item.venueName, 64) || undefined,
        distanceKm:
          typeof item.distanceKm === "number" &&
          Number.isFinite(item.distanceKm) &&
          item.distanceKm >= 0
            ? Math.min(20_000, Math.round(item.distanceKm))
            : undefined,
        tags: cleanStringList(item.tags, 3, 32),
      });
    }
  }

  const profileRaw = raw.onboardingProfile;
  const onboardingProfile =
    profileRaw && typeof profileRaw === "object"
      ? {
          favoriteArtists: cleanString(profileRaw.favoriteArtists, 400),
          favoriteFestivals: cleanString(profileRaw.favoriteFestivals, 250),
          dreamConcert: cleanString(profileRaw.dreamConcert, 200),
          selectedVibes: cleanStringList(profileRaw.selectedVibes, 12, 40),
          dislikedStyles: cleanString(profileRaw.dislikedStyles, 250),
        }
      : undefined;

  const summaryRaw = raw.recentRoundSummary;
  const recentRoundSummary =
    summaryRaw && typeof summaryRaw === "object"
      ? {
          loveNames: cleanStringList(summaryRaw.loveNames, 12, 80),
          likeNames: cleanStringList(summaryRaw.likeNames, 12, 80),
          mutedNames: cleanStringList(summaryRaw.mutedNames, 12, 80),
          neutralNames: cleanStringList(summaryRaw.neutralNames, 12, 80),
        }
      : undefined;

  return {
    roundIndex: roundIndexRaw,
    mode,
    selectedSeeds: cleanStringList(raw.selectedSeeds, 20, 60),
    onboardingProfile,
    ratedArtists,
    knownArtistNames: cleanStringList(
      raw.knownArtistNames,
      MAX_KNOWN_NAMES,
      80
    ),
    liveIntentSignals,
    recentRoundSummary,
  };
}

function formatList(names: string[]): string {
  return names.length > 0 ? names.join(", ") : "(ninguno todavía)";
}

function buildServerTunerPrompt(request: SanitizedTunerRequest): string {
  const idolArtists = request.ratedArtists
    .filter((a) => a.status === "idol")
    .map((a) => a.name);
  const loveArtists = request.ratedArtists
    .filter((a) => a.status === "love")
    .map((a) => a.name);
  const likeArtists = request.ratedArtists
    .filter((a) => a.status === "like")
    .map((a) => a.name);
  const mutedArtists = request.ratedArtists
    .filter((a) => a.status === "muted")
    .map((a) => a.name);

  const profileLines: string[] = [];
  if (request.onboardingProfile) {
    const p = request.onboardingProfile;
    if (p.favoriteArtists) {
      profileLines.push(
        `Artistas favoritos escritos por el usuario: ${p.favoriteArtists}`
      );
    }
    if (p.favoriteFestivals) {
      profileLines.push(`Festivales afines: ${p.favoriteFestivals}`);
    }
    if (p.dreamConcert) {
      profileLines.push(`Concierto soñado en directo: ${p.dreamConcert}`);
    }
    if (p.selectedVibes.length > 0) {
      profileLines.push(`Vibes seleccionadas: ${p.selectedVibes.join(", ")}`);
    }
    if (p.dislikedStyles) {
      profileLines.push(
        `Estilos que NO quiere ver (evitar estrictamente): ${p.dislikedStyles}`
      );
    }
  }

  const liveSignals = request.liveIntentSignals.map((signal) => {
    const intentLabel =
      typeof signal.distanceKm === "number" && signal.distanceKm >= 150
        ? `Me encaja (viaje · ${signal.distanceKm} km)`
        : "Me encaja";
    const place = [signal.venueName, signal.city].filter(Boolean).join(", ");
    const tagsText =
      signal.tags.length > 0 ? ` [${signal.tags.join(", ")}]` : "";
    return `- ${signal.artistName} (${intentLabel}${place ? ` · ${place}` : ""})${tagsText}`;
  });

  const existingProfileNames = Array.from(
    new Set([
      ...idolArtists,
      ...loveArtists,
      ...likeArtists,
      ...mutedArtists,
      ...request.knownArtistNames,
    ])
  ).slice(0, MAX_KNOWN_NAMES);

  const strategy =
    request.mode === "mixed"
      ? [
          `ESTRATEGIA MODO "SEÑALES MIXTAS" (Ronda ${request.roundIndex + 1}):`,
          "- Propón 6 artistas reales activos en directo que generen DUDA GENUINA combinando afinidad y choque con sus fronteras.",
          "- Rellena obligatoriamente `positiveSignal` y `negativeSignal` (máx. 7 palabras cada uno).",
          "- Rellena `suggestedBlockTag` solo si hay un subgénero muy concreto (nunca macro-géneros como rock/pop/indie/electronic).",
          "- Devuelve `normalizedSeedArtists` como [].",
        ].join("\n")
      : request.mode === "noise"
      ? [
          `ESTRATEGIA MODO "LIMPIAR RUIDO" (Ronda ${request.roundIndex + 1}):`,
          "- Propón 6 artistas reales activos en giras/salas/festivales que probablemente NO encajen con su perfil (con 1 wildcard ligeramente menos obvio).",
          "- Rellena obligatoriamente `negativeSignal` (máx. 8 palabras) y `suggestedBlockTag` (1 subgénero concreto en minúsculas con guiones, nunca rock/pop/indie/electronic).",
          "- Devuelve `normalizedSeedArtists` como [].",
        ].join("\n")
      : request.roundIndex === 0
      ? [
          "ESTRATEGIA RONDA 1 (Sonda amplia en 6 subescenas distintas):",
          "- Propón 6 artistas muy representativos que cubran 6 ramas distintas alrededor de su perfil.",
          "- Rellena `normalizedSeedArtists` con los nombres oficiales corregidos y 2-4 tags de sus artistas favoritos escritos.",
        ].join("\n")
      : [
          `ESTRATEGIA RONDA ${request.roundIndex + 1} (Profundización dinámica):`,
          "- Combina artistas clave de sus ramas ÍDOLO/LOVE más recientes con descubrimientos en directo de salas medianas y festivales europeos.",
          "- Devuelve `normalizedSeedArtists` como [].",
        ].join("\n");

  const recentLines: string[] = [];
  if (request.recentRoundSummary) {
    const s = request.recentRoundSummary;
    if (s.loveNames.length > 0)
      recentLines.push(`- LOVE última tanda: ${s.loveNames.join(", ")}`);
    if (s.likeNames.length > 0)
      recentLines.push(`- LIKE última tanda: ${s.likeNames.join(", ")}`);
    if (s.mutedNames.length > 0)
      recentLines.push(`- MUTED última tanda: ${s.mutedNames.join(", ")}`);
  }

  return [
    "Eres un curador musical experto en conciertos en directo, salas europeas y festivales.",
    `Estamos en la ronda ${request.roundIndex + 1} de calibración (modo: ${request.mode}).`,
    "",
    strategy,
    "",
    "Contexto del usuario:",
    ...(profileLines.length > 0
      ? profileLines
      : [`Semillas elegidas: ${formatList(request.selectedSeeds)}`]),
    "",
    ...(idolArtists.length > 0
      ? [`Artistas ÍDOLO (favoritos absolutos): ${formatList(idolArtists)}`]
      : []),
    `Artistas LOVE: ${formatList(loveArtists)}`,
    `Artistas LIKE: ${formatList(likeArtists)}`,
    `Artistas MUTED (NO repetir): ${formatList(mutedArtists)}`,
    ...(recentLines.length > 0
      ? ["", "Feedback de la ronda anterior:", ...recentLines]
      : []),
    "",
    "Señales reales de conciertos en directo:",
    liveSignals.length > 0
      ? liveSignals.join("\n")
      : "(sin señales de directo todavía)",
    "",
    `Artistas ya vistos o en el perfil (PROHIBIDO repetir): ${formatList(existingProfileNames)}`,
    "",
    "Reglas estrictas de salida:",
    `1. Propón exactamente ${TARGET_SUGGESTIONS_COUNT} artistas reales, activos en directo y NUEVOS.`,
    "2. `reason` en español, muy conciso (máx. 6-8 palabras).",
    '3. `tags`: entre 2 y 4 etiquetas en minúsculas (ej. "post-punk", "uk-garage").',
    "4. `roundFocus`: frase breve (máx. 8 palabras).",
    "5. Devuelve únicamente el JSON que cumple el esquema.",
  ].join("\n");
}

export async function handleTunerBatch(
  request: Request,
  env: WorkerEnv,
  requestId: string,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const auth = await requireAppToken(request, env);
  if (!auth.ok) {
    return jsonResponse(
      { error: auth.error, requestId },
      { status: auth.status, request, env, requestId }
    );
  }

  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.error(
      JSON.stringify({
        message: "tuner proxy misconfigured: missing GEMINI_API_KEY secret",
        requestId,
      })
    );
    return jsonResponse(
      {
        error: "Tuner AI service is not configured on the server.",
        requestId,
      },
      { status: 503, request, env, requestId }
    );
  }

  const bodyResult = await readBoundedJson<IncomingTunerPayload>(request);
  if (!bodyResult.ok) {
    return jsonResponse(
      { error: bodyResult.error, requestId },
      { status: bodyResult.status, request, env, requestId }
    );
  }

  const sanitized = sanitizeTunerPayload(bodyResult.data);
  if (!sanitized) {
    return jsonResponse(
      { error: "Invalid tuner request payload", requestId },
      { status: 400, request, env, requestId }
    );
  }

  const configuredModel = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const candidateModels = Array.from(
    new Set([configuredModel, ...FALLBACK_GEMINI_MODELS])
  );
  const prompt = buildServerTunerPrompt(sanitized);
  const requestBody = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.75,
      responseMimeType: "application/json",
      responseSchema: TUNER_RESPONSE_SCHEMA,
    },
  });

  let lastUpstreamStatus = 502;
  let lastUpstreamMessage = "Could not reach upstream AI provider";
  let lastRetryAfter: string | null = null;
  let lastWasTimeout = false;

  for (let i = 0; i < candidateModels.length; i += 1) {
    const model = candidateModels[i];
    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

    let upstreamResponse: Response;
    try {
      upstreamResponse = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-goog-api-key": apiKey,
        },
        body: requestBody,
        signal: controller.signal,
      });
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === "AbortError";
      lastWasTimeout = isTimeout;
      lastUpstreamStatus = isTimeout ? 504 : 502;
      lastUpstreamMessage = isTimeout
        ? "Upstream AI request timed out"
        : "Could not reach upstream AI provider";
      console.error(
        JSON.stringify({
          message: "upstream gemini fetch error",
          requestId,
          model,
          isTimeout,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      continue;
    } finally {
      clearTimeout(timeoutId);
    }

    let upstreamJson: GeminiGenerateContentResponse = {};
    try {
      upstreamJson =
        (await upstreamResponse.json()) as GeminiGenerateContentResponse;
    } catch {
      lastUpstreamStatus = upstreamResponse.status || 502;
      lastUpstreamMessage = `Upstream AI returned non-JSON response (${upstreamResponse.status})`;
      if (FALLBACK_HTTP_STATUSES.has(upstreamResponse.status)) {
        continue;
      }
      return jsonResponse(
        { error: lastUpstreamMessage, requestId },
        { status: 502, request, env, requestId }
      );
    }

    if (!upstreamResponse.ok) {
      const apiMsg = upstreamJson.error?.message
        ? upstreamJson.error.message.split(apiKey).join("[REDACTED]").slice(0, 180)
        : undefined;
      lastUpstreamStatus = upstreamResponse.status;
      lastUpstreamMessage =
        upstreamResponse.status === 429
          ? "AI rate limit reached; please retry shortly."
          : apiMsg
          ? `Upstream AI error (HTTP ${upstreamResponse.status}, ${model}): ${apiMsg}`
          : `Upstream AI error (HTTP ${upstreamResponse.status}, ${model})`;
      lastRetryAfter = upstreamResponse.headers.get("retry-after");
      console.error(
        JSON.stringify({
          message: "upstream gemini non-ok status",
          requestId,
          upstreamStatus: upstreamResponse.status,
          model,
          upstreamMessage: apiMsg,
        })
      );

      // Fail fast on auth/client errors; fall back to backup model on 404/429/5xx
      if (
        FALLBACK_HTTP_STATUSES.has(upstreamResponse.status) &&
        i + 1 < candidateModels.length
      ) {
        continue;
      }

      const clientStatus =
        upstreamResponse.status === 429
          ? 429
          : upstreamResponse.status >= 500
          ? 502
          : 500;
      return jsonResponse(
        { error: lastUpstreamMessage, requestId },
        {
          status: clientStatus,
          request,
          env,
          requestId,
          extraHeaders: lastRetryAfter
            ? { "Retry-After": lastRetryAfter }
            : undefined,
        }
      );
    }

    const rawText = upstreamJson.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      lastUpstreamStatus = 502;
      lastUpstreamMessage = `Upstream AI (${model}) returned an empty response`;
      continue;
    }

    try {
      const parsed = JSON.parse(rawText) as {
        roundFocus?: string;
        normalizedSeedArtists?: unknown[];
        suggestions?: unknown[];
      };
      if (!Array.isArray(parsed.suggestions)) {
        lastUpstreamStatus = 502;
        lastUpstreamMessage = `Upstream AI (${model}) payload missing suggestions array`;
        continue;
      }

      console.log(
        JSON.stringify({
          message: "tuner batch served",
          requestId,
          mode: sanitized.mode,
          roundIndex: sanitized.roundIndex,
          model,
          fallbackAttempt: i,
          suggestionCount: parsed.suggestions.length,
        })
      );

      return jsonResponse(
        {
          roundFocus: parsed.roundFocus,
          normalizedSeedArtists: parsed.normalizedSeedArtists ?? [],
          suggestions: parsed.suggestions,
          model,
        },
        { status: 200, request, env, requestId }
      );
    } catch {
      lastUpstreamStatus = 502;
      lastUpstreamMessage = `Upstream AI (${model}) returned invalid structured JSON`;
      continue;
    }
  }

  return jsonResponse(
    { error: lastUpstreamMessage, requestId },
    {
      status: lastWasTimeout
        ? 504
        : lastUpstreamStatus === 429
        ? 429
        : 502,
      request,
      env,
      requestId,
      extraHeaders: lastRetryAfter ? { "Retry-After": lastRetryAfter } : undefined,
    }
  );
}
