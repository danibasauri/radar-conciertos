import { hydrateOverridesPayload } from '../state/appCatalogMerge';
import type { PersistedUserOverrides, ProfileSlot } from '../types';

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
  return JSON.stringify(buildProfileBackupPayload(overrides, slot, now), null, 2);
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
    obj.overrides && typeof obj.overrides === 'object'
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
