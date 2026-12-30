import { fetchWithRetry, RADAR_BOT_USER_AGENT } from './http';

const GEMINI_API_BASE =
  'https://generativelanguage.googleapis.com/v1beta/models';

const DEFAULT_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
];

export interface GeminiJsonOptions {
  apiKey?: string;
  models?: string[];
  timeoutMs?: number;
  temperature?: number;
  /** Enable Google Search grounding tool (requires a Gemini plan with Search Grounding quota). */
  enableSearchGrounding?: boolean;
}

export function getGeminiApiKey(): string {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim() ||
    ''
  );
}

export function isSearchGroundingEnabled(): boolean {
  const flag = process.env.GEMINI_ENABLE_GROUNDING?.trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}

function redactSecret(text: string, secret: string): string {
  return secret ? text.split(secret).join('[REDACTED]') : text;
}

/**
 * Extracts a JSON object or array from a Gemini text response that may include
 * markdown code fences or brief surrounding commentary.
 */
export function extractJsonFromText(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenceMatch ? fenceMatch[1] : trimmed).trim();

  try {
    return JSON.parse(candidate);
  } catch {
    const firstObj = candidate.indexOf('{');
    const firstArr = candidate.indexOf('[');
    let start = -1;
    let end = -1;
    if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
      start = firstObj;
      end = candidate.lastIndexOf('}');
    } else if (firstArr !== -1) {
      start = firstArr;
      end = candidate.lastIndexOf(']');
    }
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('Could not parse JSON from Gemini response');
  }
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string; code?: number };
}

/**
 * Executes a Gemini `generateContent` JSON request using `gemini-3.5-flash-lite`
 * (verified HTTP 200 on the free tier). Never logs or exposes the API key.
 */
export async function generateJsonWithGemini<T>(
  prompt: string,
  options?: GeminiJsonOptions
): Promise<T> {
  const apiKey = (options?.apiKey ?? getGeminiApiKey()).trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }

  const models = options?.models ?? [
    ...(process.env.GEMINI_MODEL?.trim() ? [process.env.GEMINI_MODEL.trim()] : []),
    ...DEFAULT_GEMINI_MODELS,
  ];
  const uniqueModels = Array.from(new Set(models));
  const timeoutMs = options?.timeoutMs ?? 25_000;
  const temperature = options?.temperature ?? 0.1;
  const useSearch = Boolean(options?.enableSearchGrounding);

  let lastError: string | null = null;

  for (const model of uniqueModels) {
    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
    const bodyPayload: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: useSearch
        ? { temperature }
        : { temperature, responseMimeType: 'application/json' },
    };
    if (useSearch) {
      bodyPayload.tools = [{ google_search: {} }];
    }

    try {
      const response = await fetchWithRetry(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-goog-api-key': apiKey,
        },
        userAgent: RADAR_BOT_USER_AGENT,
        timeoutMs,
        maxRetries: 1,
        baseBackoffMs: 1200,
        body: JSON.stringify(bodyPayload),
      });

      if (response.status === 404) {
        lastError = `Model ${model} returned HTTP 404`;
        continue;
      }

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new Error(
          `Gemini HTTP ${response.status} (${model}): ${bodyText.slice(0, 180)}`
        );
      }

      const payload = (await response.json()) as GeminiGenerateContentResponse;
      const text = (payload.candidates?.[0]?.content?.parts ?? [])
        .map((part) => part.text ?? '')
        .join('\n')
        .trim();

      if (!text) {
        throw new Error(`Gemini (${model}) returned an empty response`);
      }

      return extractJsonFromText(text) as T;
    } catch (err) {
      lastError = redactSecret(
        err instanceof Error ? err.message : String(err),
        apiKey
      );
      if (
        lastError.includes('HTTP 400') ||
        lastError.includes('HTTP 401') ||
        lastError.includes('HTTP 403') ||
        lastError.includes('HTTP 429')
      ) {
        break;
      }
    }
  }

  throw new Error(lastError ?? 'Gemini generation failed');
}

export async function generateGroundedJson<T>(
  prompt: string,
  options?: Omit<GeminiJsonOptions, 'enableSearchGrounding'>
): Promise<T> {
  return generateJsonWithGemini<T>(prompt, {
    ...options,
    enableSearchGrounding: true,
  });
}
