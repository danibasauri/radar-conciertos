import fs from 'node:fs';
import path from 'node:path';
import type {
  EventsProvider,
  EventsProviderResult,
  EventsQuery,
} from '../../../src/adapters/contracts';
import {
  filterEventsByQuery,
  isUpcomingOrToday,
  normalizeText,
  slugify,
} from '../../../src/adapters/shared/normalization';
import { MOCK_VENUES } from '../../../src/data/mockVenues';
import type { Artist, Event, EventLineupEntry, Venue } from '../../../src/types';
import {
  generateGroundedJson,
  getGeminiApiKey,
  isSearchGroundingEnabled,
} from '../geminiGrounding';
import { normalizeGenreTags } from './shared';

export const DEFAULT_FESTIVALS_WATCHLIST_PATH = path.resolve(
  process.cwd(),
  'data/festivals-watchlist.json'
);

export interface FestivalWatchlistEntry {
  id: string;
  name: string;
  city: string;
  country: string;
  venueId?: string;
  venueName: string;
  lat: number;
  lng: number;
  officialUrl: string;
  defaultTags: string[];
  searchHint?: string;
  // Grounded & cached fields populated automatically by Gemini Search Grounding:
  editionYear?: number;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  lineup?: string[];
  priceLabel?: string;
  soldOut?: boolean;
  ticketUrl?: string;
  lastVerifiedAt?: string;
}

export interface FestivalsWatchlistFile {
  schemaVersion: 1;
  description?: string;
  festivals: FestivalWatchlistEntry[];
}

export interface FestivalsWatchlistProviderOptions {
  watchlistPath?: string;
  /** Re-verify cached festivals via Gemini Search Grounding after N days (default 14). */
  refreshTtlDays?: number;
  /** Max festivals to refresh per run so daily CI runs stay fast and free-tier safe. */
  maxRefreshesPerRun?: number;
  /** Polite pause between sequential Gemini grounding requests (ms). */
  delayBetweenRequestsMs?: number;
  /** Skip network grounding and read strictly from `data/festivals-watchlist.json`. */
  skipGrounding?: boolean;
}

const CANONICAL_VENUES_BY_ID = new Map<string, Venue>(
  MOCK_VENUES.map((v) => [v.id, v])
);

/**
 * Pure mapper converting curated + cached `FestivalWatchlistEntry[]` into normalized
 * `Events`, `Venues`, and neutral `Artists`. Only emits festivals with confirmed upcoming dates.
 */
export function mapWatchlistFestivalsToEvents(
  entries: FestivalWatchlistEntry[],
  now: Date = new Date()
): EventsProviderResult {
  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();

  for (const item of entries) {
    if (!item?.id || !item?.name || !item.startDate) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.startDate)) continue;

    const startsAt = `${item.startDate}T14:00:00Z`;
    const endsAt =
      item.endDate &&
      /^\d{4}-\d{2}-\d{2}$/.test(item.endDate) &&
      item.endDate > item.startDate
        ? `${item.endDate}T23:59:00Z`
        : undefined;

    if (!isUpcomingOrToday(endsAt ?? startsAt, now)) continue;

    const canonicalVenue = item.venueId
      ? CANONICAL_VENUES_BY_ID.get(item.venueId)
      : undefined;
    const venue: Venue = canonicalVenue
      ? { ...canonicalVenue }
      : {
          id: item.venueId || `v-live-${slugify(item.venueName || item.name)}-${slugify(item.city)}`,
          name: item.venueName || item.name,
          city: item.city,
          country: item.country,
          lat: item.lat,
          lng: item.lng,
          followed: false,
          sourceUrl: item.officialUrl,
        };
    venuesById.set(venue.id, venue);

    const tags = normalizeGenreTags(item.defaultTags ?? [], { maxTags: 6 });
    const rawLineup = Array.isArray(item.lineup) ? item.lineup : [];
    const cleanedNames: string[] = [];
    const seen = new Set<string>();
    for (const rawName of rawLineup) {
      const cleaned = rawName.replace(/\s+/g, ' ').trim();
      const key = normalizeText(cleaned);
      if (!cleaned || !key || seen.has(key)) continue;
      seen.add(key);
      cleanedNames.push(cleaned);
    }

    const lineupNames = cleanedNames.length > 0 ? cleanedNames : [item.name];
    const lineup: EventLineupEntry[] = lineupNames.map((name, idx) => {
      const artistId = `a-live-${slugify(name) || 'festival'}`;
      if (!artistsById.has(artistId)) {
        artistsById.set(artistId, {
          id: artistId,
          name,
          status: 'neutral',
          source: 'manual',
          // Never stamp festival aggregate genres onto individual lineup artists;
          // let enrichArtists populate each artist's own genres accurately.
          tags: [],
        });
      }
      return {
        artistId,
        artistName: name,
        role: idx < 3 ? 'headliner' : 'artist',
      };
    });

    const url =
      item.ticketUrl && /^https?:\/\/\S+$/i.test(item.ticketUrl.trim())
        ? item.ticketUrl.trim()
        : item.officialUrl;

    const editionSuffix = item.editionYear
      ? `-${item.editionYear}`
      : `-${item.startDate.slice(0, 4)}`;

    events.push({
      id: `wl-${item.id}${editionSuffix}`,
      title: item.name,
      kind: 'festival',
      venueId: venue.id,
      startsAt,
      endsAt,
      lineup,
      url,
      source: 'gemini_search',
      festivalSeriesId: item.id,
      editionYear:
        item.editionYear ?? Number.parseInt(item.startDate.slice(0, 4), 10),
      priceLabel: item.priceLabel?.trim() || undefined,
      soldOut: item.soldOut || undefined,
      inferredTags: tags.length > 0 ? tags : undefined,
      venueName: venue.name,
      municipality: venue.city,
      venueLat: venue.lat,
      venueLng: venue.lng,
    });
  }

  return {
    events,
    venues: Array.from(venuesById.values()),
    artists: Array.from(artistsById.values()),
  };
}

interface GroundedFestivalResponse {
  confirmed?: boolean;
  editionYear?: number;
  startDate?: string | null;
  endDate?: string | null;
  lineup?: string[];
  priceLabel?: string | null;
  soldOut?: boolean;
  ticketUrl?: string | null;
}

async function queryFestivalWithGrounding(
  entry: FestivalWatchlistEntry,
  now: Date
): Promise<GroundedFestivalResponse | null> {
  const todayKey = now.toISOString().slice(0, 10);
  const prompt = `Usa Google Search para verificar la próxima edición confirmada (>= ${todayKey}) del festival "${entry.name}" (${entry.city}, ${entry.country}, web oficial: ${entry.officialUrl}).
Búsqueda sugerida: ${entry.searchHint ?? `${entry.name} ${entry.city} upcoming edition dates lineup`}.

Devuelve ÚNICAMENTE un objeto JSON válido con este esquema (sin texto fuera del JSON):
{
  "confirmed": true,
  "editionYear": 2027,
  "startDate": "YYYY-MM-DD",
  "endDate": "YYYY-MM-DD",
  "lineup": ["Artista 1", "Artista 2"],
  "priceLabel": "180 €",
  "soldOut": false,
  "ticketUrl": "https://..."
}

Reglas estrictas:
- Si las fechas exactas de la próxima edición >= ${todayKey} NO están anunciadas oficialmente todavía, devuelve {"confirmed": false, "startDate": null, "endDate": null, "lineup": []}.
- En "lineup" incluye SOLO artistas realmente confirmados oficialmente para ESA edición futura (máximo 45 artistas principales). Si el cartel aún no se ha anunciado, devuelve "lineup": [] — NUNCA copies artistas de ediciones pasadas ni inventes nombres.
- Si es un festival de 1 solo día, pon "endDate": null o igual a "startDate".
- En "priceLabel" pon el precio oficial del abono/entrada si está publicado (ej. "195 €", "85 £"); si no, null.`;

  const res = await generateGroundedJson<GroundedFestivalResponse>(prompt, {
    timeoutMs: 25_000,
  });
  return res ?? null;
}

/**
 * Curated European & Basque festivals provider backed by `data/festivals-watchlist.json`
 * and enriched incrementally with Gemini + Google Search Grounding (cached in the repo).
 */
export class FestivalsWatchlistProvider implements EventsProvider {
  readonly sourceId = 'gemini_search' as const;
  private readonly watchlistPath: string;
  private readonly refreshTtlMs: number;
  private readonly maxRefreshesPerRun: number;
  private readonly delayBetweenRequestsMs: number;
  private readonly skipGrounding: boolean;

  constructor(options?: FestivalsWatchlistProviderOptions) {
    this.watchlistPath = options?.watchlistPath ?? DEFAULT_FESTIVALS_WATCHLIST_PATH;
    this.refreshTtlMs = (options?.refreshTtlDays ?? 14) * 24 * 60 * 60 * 1000;
    this.maxRefreshesPerRun = options?.maxRefreshesPerRun ?? 20;
    this.delayBetweenRequestsMs = options?.delayBetweenRequestsMs ?? 900;
    this.skipGrounding = options?.skipGrounding ?? false;
  }

  private readWatchlist(): FestivalsWatchlistFile {
    if (!fs.existsSync(this.watchlistPath)) {
      return { schemaVersion: 1, festivals: [] };
    }
    return JSON.parse(
      fs.readFileSync(this.watchlistPath, 'utf8')
    ) as FestivalsWatchlistFile;
  }

  private writeWatchlist(file: FestivalsWatchlistFile): void {
    fs.mkdirSync(path.dirname(this.watchlistPath), { recursive: true });
    fs.writeFileSync(
      this.watchlistPath,
      `${JSON.stringify(file, null, 2)}\n`,
      'utf8'
    );
  }

  async fetchUpcomingEvents(query?: EventsQuery): Promise<EventsProviderResult> {
    const now = new Date();
    const watchlist = this.readWatchlist();
    const entries = watchlist.festivals ?? [];

    const canGround =
      !this.skipGrounding &&
      isSearchGroundingEnabled() &&
      Boolean(getGeminiApiKey());
    if (canGround) {
      const staleIndices: number[] = [];
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const lastMs = entry.lastVerifiedAt ? Date.parse(entry.lastVerifiedAt) : Number.NaN;
        const isStale =
          Number.isNaN(lastMs) || now.getTime() - lastMs >= this.refreshTtlMs;
        if (isStale) {
          staleIndices.push(i);
          if (staleIndices.length >= this.maxRefreshesPerRun) break;
        }
      }

      let updatedCount = 0;
      for (let s = 0; s < staleIndices.length; s += 1) {
        const idx = staleIndices[s];
        const entry = entries[idx];
        try {
          const fresh = await queryFestivalWithGrounding(entry, now);
          if (fresh) {
            const validStart =
              fresh.confirmed &&
              typeof fresh.startDate === 'string' &&
              /^\d{4}-\d{2}-\d{2}$/.test(fresh.startDate) &&
              isUpcomingOrToday(`${fresh.startDate}T23:59:00Z`, now)
                ? fresh.startDate
                : undefined;

            const validEnd =
              validStart &&
              typeof fresh.endDate === 'string' &&
              /^\d{4}-\d{2}-\d{2}$/.test(fresh.endDate) &&
              fresh.endDate > validStart
                ? fresh.endDate
                : undefined;

            const freshLineup = Array.isArray(fresh.lineup)
              ? fresh.lineup
                  .filter((a): a is string => typeof a === 'string')
                  .map((a) => a.trim())
                  .filter((a) => a.length >= 2)
                  .slice(0, 45)
              : [];

            const nextEditionYear =
              typeof fresh.editionYear === 'number'
                ? fresh.editionYear
                : validStart
                ? Number.parseInt(validStart.slice(0, 4), 10)
                : entry.editionYear;
            const editionRolledOver =
              typeof nextEditionYear === 'number' &&
              typeof entry.editionYear === 'number' &&
              nextEditionYear !== entry.editionYear;

            entries[idx] = {
              ...entry,
              editionYear: nextEditionYear,
              startDate:
                validStart ??
                (entry.startDate &&
                isUpcomingOrToday(`${entry.startDate}T23:59:00Z`, now)
                  ? entry.startDate
                  : undefined),
              endDate: validEnd ?? (validStart ? undefined : entry.endDate),
              lineup:
                freshLineup.length > 0
                  ? freshLineup
                  : editionRolledOver
                  ? []
                  : entry.lineup,
              priceLabel:
                typeof fresh.priceLabel === 'string' && fresh.priceLabel.trim()
                  ? fresh.priceLabel.trim()
                  : entry.priceLabel,
              soldOut:
                typeof fresh.soldOut === 'boolean' ? fresh.soldOut : entry.soldOut,
              ticketUrl:
                typeof fresh.ticketUrl === 'string' &&
                /^https?:\/\/\S+$/i.test(fresh.ticketUrl.trim())
                  ? fresh.ticketUrl.trim()
                  : entry.ticketUrl,
              lastVerifiedAt: now.toISOString(),
            };
            updatedCount += 1;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(
            `[festivals-watchlist] Grounding failed for "${entry.name}": ${msg}`
          );
          if (
            msg.includes('HTTP 401') ||
            msg.includes('HTTP 403') ||
            msg.includes('HTTP 429')
          ) {
            console.warn(
              `[festivals-watchlist] Stopping festival grounding early for this run (quota/auth).`
            );
            break;
          }
        }

        if (s + 1 < staleIndices.length && this.delayBetweenRequestsMs > 0) {
          await new Promise((resolve) =>
            setTimeout(resolve, this.delayBetweenRequestsMs)
          );
        }
      }

      if (updatedCount > 0) {
        this.writeWatchlist({ ...watchlist, festivals: entries });
        console.log(
          `[festivals-watchlist] Grounding refreshed ${updatedCount}/${staleIndices.length} stale festival(s).`
        );
      }
    }

    const mapped = mapWatchlistFestivalsToEvents(entries, now);
    const venuesById = new Map(mapped.venues.map((v) => [v.id, v]));
    const filteredEvents = filterEventsByQuery(mapped.events, venuesById, query);
    return {
      events: filteredEvents,
      venues: mapped.venues,
      artists: mapped.artists,
    };
  }
}
