import type {
  Artist,
  OnboardingProfile,
  TunerBatch,
  TunerRequest,
  TunerSuggestion,
} from '../../types';
import type { TunerProvider } from '../contracts';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 2;
const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504]);
const TARGET_SUGGESTIONS_COUNT = 6;
const MAX_KNOWN_NAMES_IN_PROMPT = 90;

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const TUNER_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    roundFocus: { type: 'STRING' },
    normalizedSeedArtists: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          tags: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
        },
        required: ['name', 'tags'],
      },
    },
    suggestions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          reason: { type: 'STRING' },
          tags: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
        },
        required: ['name', 'reason', 'tags'],
      },
    },
  },
  required: ['suggestions'],
} as const;

interface RawGeminiNormalizedSeed {
  name?: unknown;
  tags?: unknown;
}

interface RawGeminiSuggestion {
  name?: unknown;
  reason?: unknown;
  tags?: unknown;
}

interface RawGeminiPayload {
  roundFocus?: unknown;
  normalizedSeedArtists?: RawGeminiNormalizedSeed[];
  suggestions?: RawGeminiSuggestion[];
}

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

export interface GeminiTunerProviderOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeRetryDelayMs(attempt: number, retryAfterHeader?: string | null): number {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(8_000, Math.max(1_500, Math.round(seconds * 1000)));
    }
  }
  // Progressive backoff with small jitter: ~2.5s on retry 1, ~5s on retry 2
  const baseMs = 2_500 * (attempt + 1);
  const jitterMs = Math.round(Math.random() * 500);
  return baseMs + jitterMs;
}

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function slugifyArtistId(name: string): string {
  const slug = normalizeName(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `a-gemini-${slug || 'artist'}`;
}

function normalizeTags(rawTags: unknown): string[] {
  if (!Array.isArray(rawTags)) return [];
  return rawTags
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 4);
}

function formatList(names: string[]): string {
  return names.length > 0 ? names.join(', ') : '(ninguno todavía)';
}

function formatProfileContext(profile?: OnboardingProfile): string[] {
  if (!profile) return [];
  const lines: string[] = [];
  if (profile.favoriteArtists.trim()) {
    lines.push(
      `Artistas favoritos escritos por el usuario (anclas principales): ${profile.favoriteArtists.trim()}`
    );
  }
  if (profile.favoriteFestivals.trim()) {
    lines.push(
      `Festivales cuyo cartel suele encajarle: ${profile.favoriteFestivals.trim()}`
    );
  }
  if (profile.dreamConcert.trim()) {
    lines.push(
      `Concierto al que viajaría / le encantaría ver en directo: ${profile.dreamConcert.trim()}`
    );
  }
  if (profile.selectedVibes.length > 0) {
    lines.push(`Vibes / escenas seleccionadas: ${profile.selectedVibes.join(', ')}`);
  }
  if (profile.dislikedStyles.trim()) {
    lines.push(
      `Estilos o cosas que NO quiere ver ni en pintura (evitar estrictamente): ${profile.dislikedStyles.trim()}`
    );
  }
  return lines;
}

function buildAdaptiveRoundStrategy(request: TunerRequest): string {
  const { roundIndex, recentRoundSummary } = request;

  if (roundIndex === 0) {
    return [
      'ESTRATEGIA RONDA 1 (Sonda amplia — máxima información en 6 clics):',
      '- Propón 6 artistas muy representativos que cubran 6 SUBESCENAS / RAMAS DISTINTAS alrededor de sus artistas favoritos, festivales y concierto soñado.',
      '- Evita repetir 6 clones del mismo subgénero: busca variedad inteligente (ej. una opción más club/electrónica, una más melódica, una más guitarrera/banda, una de directo intenso, una de sala mediana europea, una más alternativa/festivalera, adaptadas siempre a su perfil).',
      '- Además, rellena `normalizedSeedArtists` con los nombres oficiales bien escritos (corrigiendo posibles typos) y 2-4 tags de los artistas concretos que haya escrito en "Artistas favoritos".',
    ].join('\n');
  }

  if (roundIndex === 1) {
    return [
      'ESTRATEGIA RONDA 2 (Doblar apuesta + frontera):',
      '- 4 artistas profundizando en las ramas donde acaba de marcar LOVE o LIKE.',
      '- 2 artistas "puente" hacia subescenas adyacentes que aún no ha explorado, descartando por completo las ramas donde marcó MUTED.',
      '- Devuelve `normalizedSeedArtists` como array vacío [].',
    ].join('\n');
  }

  const hitsLastRound =
    (recentRoundSummary?.loveNames.length ?? 0) +
    (recentRoundSummary?.likeNames.length ?? 0);
  const missesLastRound =
    (recentRoundSummary?.mutedNames.length ?? 0) +
    (recentRoundSummary?.neutralNames.length ?? 0);

  if (recentRoundSummary && hitsLastRound <= 1 && missesLastRound >= 3) {
    return [
      `ESTRATEGIA RONDA ${roundIndex + 1} (Pivote adaptativo):`,
      `- En la tanda anterior casi nada encajó (${hitsLastRound} aciertos, ${missesLastRound} descartes/neutrales).`,
      '- Cambia de ángulo: aléjate de las últimas sugerencias descartadas y explora otra faceta distinta derivada de sus festivales favoritos, su concierto soñado o sus LOVE históricos.',
      '- Devuelve `normalizedSeedArtists` como array vacío [].',
    ].join('\n');
  }

  return [
    `ESTRATEGIA RONDA ${roundIndex + 1} (Profundización dinámica):`,
    '- Sigue afinando el radar: combina artistas clave de sus ramas LOVE más recientes con bandas/productores muy recomendables en directo de salas medianas y giras europeas.',
    '- Incluye al menos 1-2 descubrimientos menos obvios pero de altísima afinidad.',
    '- Devuelve `normalizedSeedArtists` como array vacío [].',
  ].join('\n');
}

function buildTunerPrompt(request: TunerRequest): string {
  const loveArtists = request.ratedArtists
    .filter((a) => a.status === 'love')
    .map((a) => a.name);

  const likeArtists = request.ratedArtists
    .filter((a) => a.status === 'like')
    .map((a) => a.name);

  const mutedArtists = request.ratedArtists
    .filter((a) => a.status === 'muted')
    .map((a) => a.name);

  const liveSignals = (request.liveIntentSignals ?? []).map((signal) => {
    const intentLabel =
      typeof signal.distanceKm === 'number' && signal.distanceKm >= 150
        ? `Me encaja (viaje · ${Math.round(signal.distanceKm)} km)`
        : 'Me encaja';
    const place = [signal.venueName, signal.city].filter(Boolean).join(', ');
    const tagsText =
      signal.tags.length > 0 ? ` [${signal.tags.slice(0, 3).join(', ')}]` : '';
    return `- ${signal.artistName} (${intentLabel}${place ? ` · ${place}` : ''})${tagsText}`;
  });

  const existingProfileNames = Array.from(
    new Set([
      ...loveArtists,
      ...likeArtists,
      ...mutedArtists,
      ...(request.knownArtistNames ?? []),
    ])
  ).slice(-MAX_KNOWN_NAMES_IN_PROMPT);

  const profileLines = formatProfileContext(request.onboardingProfile);
  const recentLines: string[] = [];
  if (request.recentRoundSummary) {
    const s = request.recentRoundSummary;
    if (s.loveNames.length > 0) recentLines.push(`- LOVE última tanda: ${s.loveNames.join(', ')}`);
    if (s.likeNames.length > 0) recentLines.push(`- LIKE última tanda: ${s.likeNames.join(', ')}`);
    if (s.mutedNames.length > 0) recentLines.push(`- MUTED última tanda: ${s.mutedNames.join(', ')}`);
  }

  return [
    'Eres un curador musical experto en conciertos en directo, salas europeas y festivales.',
    `Estamos en la ronda ${request.roundIndex + 1} de calibración dinámica del perfil del usuario.`,
    '',
    buildAdaptiveRoundStrategy(request),
    '',
    'Contexto inicial del usuario:',
    ...(profileLines.length > 0
      ? profileLines
      : [`Semillas elegidas: ${formatList(request.selectedSeeds)}`]),
    '',
    `Artistas LOVE acumulados (ancla principal): ${formatList(loveArtists)}`,
    `Artistas LIKE acumulados (contexto secundario): ${formatList(likeArtists)}`,
    `Artistas MUTED (LISTA NEGRA ESTRICTA — prohibido repetirlos o sugerir proyectos casi idénticos): ${formatList(mutedArtists)}`,
    ...(recentLines.length > 0 ? ['', 'Feedback inmediato de la ronda anterior:', ...recentLines] : []),
    '',
    'Señales reales de conciertos en directo (going / would_go):',
    liveSignals.length > 0 ? liveSignals.join('\n') : '(sin señales de directo todavía)',
    '',
    `Artistas ya vistos o en el perfil del usuario (NO repetir ninguno de estos): ${formatList(existingProfileNames)}`,
    '',
    'Reglas estrictas de salida:',
    `1. Propón exactamente ${TARGET_SUGGESTIONS_COUNT} artistas reales, activos en directo y NUEVOS que no aparezcan en las listas anteriores ni en MUTED ni en sus favoritos ya escritos.`,
    '2. `reason` en español, muy conciso (máximo 6-8 palabras), explicando qué rama o encaje representa.',
    '3. `tags`: entre 2 y 4 etiquetas en minúsculas (género/escena, ej: "post-punk", "uk-garage", "live-av").',
    '4. `roundFocus`: frase breve (máx. 8 palabras) describiendo el enfoque de esta tanda.',
    '5. Devuelve únicamente el JSON que cumple el esquema.',
  ].join('\n');
}

/**
 * Gemini REST API implementation of TunerProvider using Structured Outputs
 * (`responseMimeType: "application/json"` + `responseSchema`) with unlimited
 * adaptive calibration rounds.
 */
export class GeminiTunerProvider implements TunerProvider {
  readonly providerId = 'gemini' as const;

  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options?: GeminiTunerProviderOptions) {
    this.apiKey = (
      options?.apiKey ??
      process.env.EXPO_PUBLIC_GEMINI_API_KEY ??
      ''
    ).trim();
    this.model =
      (options?.model ?? process.env.EXPO_PUBLIC_GEMINI_MODEL ?? '').trim() ||
      DEFAULT_GEMINI_MODEL;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = options?.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  /** Null indicates unlimited dynamic rounds until the user chooses to stop. */
  getTotalRounds(): number | null {
    return null;
  }

  async getBatch(request: TunerRequest): Promise<TunerBatch> {
    if (!this.apiKey) {
      throw new Error(
        'Falta EXPO_PUBLIC_GEMINI_API_KEY para consultar Gemini.'
      );
    }

    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(this.model)}:generateContent`;
    const prompt = buildTunerPrompt(request);
    const body = JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt }],
        },
      ],
      generationConfig: {
        temperature: 0.75,
        responseMimeType: 'application/json',
        responseSchema: TUNER_RESPONSE_SCHEMA,
      },
    });

    const data = await this.fetchWithRetry(endpoint, body);

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Gemini devolvió una respuesta vacía. Pulsa Reintentar.');
    }

    let parsed: RawGeminiPayload;
    try {
      parsed = JSON.parse(rawText) as RawGeminiPayload;
    } catch {
      throw new Error(
        'No se pudo interpretar el JSON estructurado de Gemini. Pulsa Reintentar.'
      );
    }

    const normalizedSeedArtists =
      request.roundIndex === 0 ? this.mapNormalizedSeeds(parsed) : [];

    const suggestions = this.mapSuggestions(parsed, request, normalizedSeedArtists);
    if (suggestions.length === 0) {
      throw new Error(
        'Gemini no devolvió artistas nuevos válidos para esta tanda. Pulsa Reintentar.'
      );
    }

    const roundFocus =
      typeof parsed.roundFocus === 'string' && parsed.roundFocus.trim().length > 0
        ? parsed.roundFocus.trim()
        : request.roundIndex === 0
        ? 'Exploración amplia en 6 ramas distintas'
        : 'Afinando según tus últimas respuestas';

    return {
      roundIndex: request.roundIndex,
      totalRounds: null,
      title: `Ronda ${request.roundIndex + 1} · ${roundFocus}`,
      subtitle:
        request.roundIndex === 0
          ? 'Valora lo que conozcas o te llame; en la siguiente ronda ajustamos el tiro.'
          : 'Puedes pedir tantas tandas como quieras o pulsar Terminar en cualquier momento.',
      suggestions,
      normalizedSeedArtists,
      hasMore: true,
      provider: this.providerId,
    };
  }

  private async fetchWithRetry(
    endpoint: string,
    body: string
  ): Promise<GeminiGenerateContentResponse> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body,
          signal: controller.signal,
        });
      } catch (error) {
        const isTimeout = error instanceof Error && error.name === 'AbortError';
        lastError = new Error(
          isTimeout
            ? `Gemini superó el tiempo límite (${Math.round(this.timeoutMs / 1000)}s). Reintenta en unos segundos.`
            : 'No se pudo conectar con Gemini. Revisa tu conexión a internet e inténtalo de nuevo.'
        );
        if (attempt < this.maxRetries) {
          await sleep(computeRetryDelayMs(attempt));
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timeoutId);
      }

      let data: GeminiGenerateContentResponse = {};
      try {
        data = (await response.json()) as GeminiGenerateContentResponse;
      } catch {
        if (RETRYABLE_HTTP_STATUSES.has(response.status) && attempt < this.maxRetries) {
          await sleep(computeRetryDelayMs(attempt, response.headers.get('retry-after')));
          continue;
        }
        throw new Error(`Respuesta inválida de Gemini (HTTP ${response.status}).`);
      }

      if (response.ok) {
        return data;
      }

      if (RETRYABLE_HTTP_STATUSES.has(response.status) && attempt < this.maxRetries) {
        await sleep(computeRetryDelayMs(attempt, response.headers.get('retry-after')));
        continue;
      }

      const apiMsg = data.error?.message;
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          'API key de Gemini no válida o sin permisos. Revisa EXPO_PUBLIC_GEMINI_API_KEY.'
        );
      }
      if (response.status === 429) {
        throw new Error(
          'Gemini recibió demasiadas peticiones seguidas. Espera unos segundos y pulsa Reintentar.'
        );
      }
      throw new Error(
        apiMsg
          ? `Error de Gemini (${response.status}): ${apiMsg}`
          : `Error de Gemini (HTTP ${response.status}).`
      );
    }

    throw (
      lastError ??
      new Error('No se pudo obtener respuesta de Gemini. Pulsa Reintentar.')
    );
  }

  private mapNormalizedSeeds(payload: RawGeminiPayload): Artist[] {
    if (!Array.isArray(payload.normalizedSeedArtists)) {
      return [];
    }

    const seen = new Set<string>();
    const results: Artist[] = [];

    for (const item of payload.normalizedSeedArtists) {
      if (!item || typeof item.name !== 'string') continue;
      const cleanName = item.name.trim();
      if (!cleanName) continue;

      const normalized = normalizeName(cleanName);
      if (seen.has(normalized)) continue;
      seen.add(normalized);

      results.push({
        id: slugifyArtistId(cleanName),
        name: cleanName,
        status: 'love',
        source: 'manual',
        tags: normalizeTags(item.tags),
      });
    }

    return results;
  }

  private mapSuggestions(
    payload: RawGeminiPayload,
    request: TunerRequest,
    normalizedSeeds: Artist[]
  ): TunerSuggestion[] {
    if (!Array.isArray(payload.suggestions)) {
      return [];
    }

    const blockedNames = new Set<string>();
    for (const artist of request.ratedArtists) {
      blockedNames.add(normalizeName(artist.name));
    }
    for (const name of request.knownArtistNames ?? []) {
      blockedNames.add(normalizeName(name));
    }
    for (const seedArtist of normalizedSeeds) {
      blockedNames.add(normalizeName(seedArtist.name));
    }
    if (request.onboardingProfile?.favoriteArtists) {
      for (const raw of request.onboardingProfile.favoriteArtists.split(/[,;\n]+/)) {
        const trimmed = raw.trim();
        if (trimmed) blockedNames.add(normalizeName(trimmed));
      }
    }

    const blockedIds = new Set(request.excludedArtistIds);
    const seenBatchNames = new Set<string>();
    const results: TunerSuggestion[] = [];

    for (const item of payload.suggestions) {
      if (!item || typeof item.name !== 'string') continue;
      const cleanName = item.name.trim();
      if (!cleanName) continue;

      const normalized = normalizeName(cleanName);
      if (blockedNames.has(normalized) || seenBatchNames.has(normalized)) {
        continue;
      }

      const id = slugifyArtistId(cleanName);
      if (blockedIds.has(id)) {
        continue;
      }

      const tags = normalizeTags(item.tags);

      const reason =
        typeof item.reason === 'string' && item.reason.trim().length > 0
          ? item.reason.trim()
          : 'Afín a tus artistas ancla en directo';

      const artist: Artist = {
        id,
        name: cleanName,
        status: 'neutral',
        source: 'suggested',
        tags,
      };

      seenBatchNames.add(normalized);
      results.push({
        artist,
        reason,
        matchedSeeds: request.selectedSeeds.slice(0, 3),
      });

      if (results.length >= TARGET_SUGGESTIONS_COUNT) {
        break;
      }
    }

    return results;
  }
}
