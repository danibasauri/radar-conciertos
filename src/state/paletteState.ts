import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import {
  AFFINITY_PALETTES,
  DEFAULT_AFFINITY_PALETTE_ID,
  getEventAffinityMetaForTiers,
  parseAffinityPaletteId,
  type AffinityPaletteDefinition,
  type AffinityPaletteId,
  type EventAffinityMeta,
} from '../themePalettes';

const PALETTE_STORAGE_KEY = 'radar-conciertos:affinity-palette:v1';

export interface ActiveAffinityPalette extends AffinityPaletteDefinition {
  readonly getEventAffinityMeta: (score: number) => EventAffinityMeta;
}

const ACTIVE_PALETTES: Record<AffinityPaletteId, ActiveAffinityPalette> = {
  brasa: {
    ...AFFINITY_PALETTES.brasa,
    getEventAffinityMeta: (score) =>
      getEventAffinityMetaForTiers(score, AFFINITY_PALETTES.brasa.affinityTiers),
  },
  pulso: {
    ...AFFINITY_PALETTES.pulso,
    getEventAffinityMeta: (score) =>
      getEventAffinityMetaForTiers(score, AFFINITY_PALETTES.pulso.affinityTiers),
  },
  espectro: {
    ...AFFINITY_PALETTES.espectro,
    getEventAffinityMeta: (score) =>
      getEventAffinityMetaForTiers(
        score,
        AFFINITY_PALETTES.espectro.affinityTiers
      ),
  },
  sonar: {
    ...AFFINITY_PALETTES.sonar,
    getEventAffinityMeta: (score) =>
      getEventAffinityMetaForTiers(score, AFFINITY_PALETTES.sonar.affinityTiers),
  },
  minimal: {
    ...AFFINITY_PALETTES.minimal,
    getEventAffinityMeta: (score) =>
      getEventAffinityMetaForTiers(
        score,
        AFFINITY_PALETTES.minimal.affinityTiers
      ),
  },
};

let currentPaletteId: AffinityPaletteId = DEFAULT_AFFINITY_PALETTE_ID;
let hydrationStarted = false;
let userHasMutated = false;

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hydrateAffinityPalette(): void {
  if (hydrationStarted) return;
  hydrationStarted = true;
  AsyncStorage.getItem(PALETTE_STORAGE_KEY)
    .then((raw) => {
      if (userHasMutated) return;
      const parsed = parseAffinityPaletteId(raw);
      if (parsed && parsed !== currentPaletteId) {
        currentPaletteId = parsed;
        emit();
      }
    })
    .catch(() => {
      // Non-fatal in memory-only environments
    });
}

export function getAffinityPaletteId(): AffinityPaletteId {
  return currentPaletteId;
}

export function getActiveAffinityPalette(): ActiveAffinityPalette {
  return ACTIVE_PALETTES[currentPaletteId];
}

export function setAffinityPaletteId(next: AffinityPaletteId): void {
  userHasMutated = true;
  if (currentPaletteId === next) return;
  currentPaletteId = next;
  emit();
  AsyncStorage.setItem(PALETTE_STORAGE_KEY, next).catch(() => {
    // Non-fatal
  });
}

export function useAffinityPaletteId(): AffinityPaletteId {
  return useSyncExternalStore(subscribe, getAffinityPaletteId);
}

export function useAffinityPalette(): ActiveAffinityPalette {
  return useSyncExternalStore(subscribe, getActiveAffinityPalette);
}
