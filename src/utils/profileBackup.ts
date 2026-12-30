import { hydrateOverridesPayload } from '../state/appCatalogMerge';
import type { Artist, PersistedUserOverrides, ProfileSlot } from '../types';

export interface ProfileBackupSummary {
  idolArtists: number;
  loveArtists: number;
  likeArtists: number;
  mutedArtists: number;
  attendedEvents: number;
  interestedEvents: number;
  savedEventSnapshots: number;
}

export interface ProfileBackupPayload {
  schemaVersion: 1;
  app: 'radar-conciertos';
  exportedAt: string;
  slot: ProfileSlot;
  summary: ProfileBackupSummary;
  overrides: PersistedUserOverrides;
}

export function summarizeOverridesForBackup(
  overrides: PersistedUserOverrides
): ProfileBackupSummary {
  let idolArtists = 0;
  let loveArtists = 0;
  let likeArtists = 0;
  let mutedArtists = 0;
  for (const status of Object.values(overrides.artistStatuses ?? {})) {
    if (status === 'idol') idolArtists += 1;
    else if (status === 'love') loveArtists += 1;
    else if (status === 'like') likeArtists += 1;
    else if (status === 'muted') mutedArtists += 1;
  }

  let attendedEvents = 0;
  let interestedEvents = 0;
  for (const intent of Object.values(overrides.eventIntents ?? {})) {
    if (intent === 'attended') attendedEvents += 1;
    else if (intent === 'interested') interestedEvents += 1;
  }

  const savedEventSnapshots = Object.keys(overrides.savedEvents ?? {}).length;

  return {
    idolArtists,
    loveArtists,
    likeArtists,
    mutedArtists,
    attendedEvents,
    interestedEvents,
    savedEventSnapshots,
  };
}

export function buildProfileBackupPayload(
  overrides: PersistedUserOverrides,
  slot: ProfileSlot = 'main',
  now: Date = new Date()
): ProfileBackupPayload {
  return {
    schemaVersion: 1,
    app: 'radar-conciertos',
    exportedAt: now.toISOString(),
    slot,
    summary: summarizeOverridesForBackup(overrides),
    overrides,
  };
}

export function serializeProfileBackup(
  overrides: PersistedUserOverrides,
  slot: ProfileSlot = 'main',
  now: Date = new Date()
): string {
  return JSON.stringify(buildProfileBackupPayload(overrides, slot, now));
}

export type ParseProfileBackupResult =
  | {
      ok: true;
      overrides: PersistedUserOverrides;
      summary: ProfileBackupSummary;
      exportedAt?: string;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Validates and hydrates a pasted backup JSON (accepts either the wrapped
 * `ProfileBackupPayload` or a bare `PersistedUserOverrides` object).
 */
export function parseProfileBackupJson(rawJson: string): ParseProfileBackupResult {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { ok: false, error: 'Pega primero el JSON de tu copia de seguridad.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      ok: false,
      error: 'El texto no es un JSON válido. Asegúrate de copiar la copia completa.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Formato de copia no reconocido.' };
  }

  const obj = parsed as Record<string, unknown>;
  const rawOverrides =
    obj.overrides &&
    typeof obj.overrides === 'object' &&
    !Array.isArray(obj.overrides)
      ? (obj.overrides as Partial<PersistedUserOverrides>)
      : 'artistStatuses' in obj || 'eventIntents' in obj
      ? (obj as Partial<PersistedUserOverrides>)
      : null;

  if (!rawOverrides) {
    return {
      ok: false,
      error:
        'Este JSON no contiene datos de perfil de Radar Conciertos (falta el bloque "overrides").',
    };
  }

  const overrides = hydrateOverridesPayload(rawOverrides);
  const summary = summarizeOverridesForBackup(overrides);
  return {
    ok: true,
    overrides,
    summary,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined,
  };
}

export function formatBackupSummaryText(
  json: string,
  summary: ProfileBackupSummary
): string {
  const kb = Math.max(1, Math.round(json.length / 1024));
  const totalArtists =
    (summary.idolArtists ?? 0) +
    summary.loveArtists +
    summary.likeArtists +
    summary.mutedArtists;
  return `Copia lista (${kb} KB · ${totalArtists} artistas, ${summary.attendedEvents} fui, ${summary.interestedEvents} me cuadra).`;
}

export interface PositiveArtistsExportResult {
  text: string;
  counts: {
    idol: number;
    love: number;
    like: number;
    total: number;
  };
}

export interface PositiveArtistsExportOptions {
  idolArtistIds?: ReadonlySet<string>;
  loveArtistIds?: ReadonlySet<string>;
  likeArtistIds?: ReadonlySet<string>;
}

/**
 * Formats all positive-rated artists (`idol`, `love`, `like`) as a compact,
 * human-readable plain-text list compatible with `scripts/enrich-priority-artists.ts --file`.
 * Uses O(1) derived index sets when provided so Hermes never scans/sorts all ~8,800 catalog artists.
 */
export function formatPositiveArtistsExport(
  artistsById: Record<string, Artist>,
  indices?: PositiveArtistsExportOptions
): PositiveArtistsExportResult {
  const buckets: Record<'idol' | 'love' | 'like', string[]> = {
    idol: [],
    love: [],
    like: [],
  };
  const seenNorm = new Set<string>();

  const pushArtist = (
    status: 'idol' | 'love' | 'like',
    artist: Artist | undefined
  ) => {
    if (!artist) return;
    const clean = artist.name.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const norm = clean
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (seenNorm.has(norm)) return;
    seenNorm.add(norm);
    buckets[status].push(clean);
  };

  if (indices?.idolArtistIds && indices?.loveArtistIds && indices?.likeArtistIds) {
    for (const id of indices.idolArtistIds) pushArtist('idol', artistsById[id]);
    for (const id of indices.loveArtistIds) pushArtist('love', artistsById[id]);
    for (const id of indices.likeArtistIds) pushArtist('like', artistsById[id]);
  } else {
    for (const artist of Object.values(artistsById)) {
      if (
        artist.status === 'idol' ||
        artist.status === 'love' ||
        artist.status === 'like'
      ) {
        pushArtist(artist.status, artist);
      }
    }
  }

  // Fast ASCII-friendly sort only on the small rated buckets (never on full catalog)
  const fastSort = (a: string, b: string) =>
    a.toLowerCase() < b.toLowerCase()
      ? -1
      : a.toLowerCase() > b.toLowerCase()
      ? 1
      : 0;
  buckets.idol.sort(fastSort);
  buckets.love.sort(fastSort);
  buckets.like.sort(fastSort);

  const total =
    buckets.idol.length + buckets.love.length + buckets.like.length;
  const lines: string[] = [
    `# Radar Conciertos · Artistas positivos (${total})`,
  ];

  if (buckets.idol.length > 0) {
    lines.push('', `# IDOL (${buckets.idol.length})`, ...buckets.idol);
  }
  if (buckets.love.length > 0) {
    lines.push('', `# LOVE (${buckets.love.length})`, ...buckets.love);
  }
  if (buckets.like.length > 0) {
    lines.push('', `# LIKE (${buckets.like.length})`, ...buckets.like);
  }

  return {
    text: `${lines.join('\n')}\n`,
    counts: {
      idol: buckets.idol.length,
      love: buckets.love.length,
      like: buckets.like.length,
      total,
    },
  };
}
