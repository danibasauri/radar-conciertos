import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import {
  findTightestScopeForEffort,
  getMaxEffortTierForScope,
  RADAR_SCOPES,
  type RadarScopeIndex,
  type RadarScopeSpec,
} from './radarScopes';

export {
  findTightestScopeForEffort,
  getMaxEffortTierForScope,
  RADAR_SCOPES,
  type RadarScopeIndex,
  type RadarScopeSpec,
};

const SCOPE_STORAGE_KEY = 'radar-conciertos:radar-scope:v1';

interface RadarViewSnapshot {
  readonly scopeIndex: RadarScopeIndex;
  readonly selectedDateKey: string | null;
}

let snapshot: RadarViewSnapshot = {
  scopeIndex: 0,
  selectedDateKey: null,
};

let hydrationStarted = false;
let userHasMutatedScope = false;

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

function parsePersistedScope(raw: string | null): RadarScopeIndex | null {
  if (raw === '0') return 0;
  if (raw === '1') return 1;
  if (raw === '2') return 2;
  if (raw === '3') return 3;
  return null;
}

/**
 * Hydrates the last user-selected Radar scope from AsyncStorage (defaults to `0` = `LOCAL`).
 * Safe to invoke multiple times; ignores stale async hydration if the user already tapped a scope.
 */
export function hydrateRadarScope(): void {
  if (hydrationStarted) return;
  hydrationStarted = true;
  AsyncStorage.getItem(SCOPE_STORAGE_KEY)
    .then((raw) => {
      if (userHasMutatedScope) return;
      const parsed = parsePersistedScope(raw);
      if (parsed !== null && parsed !== snapshot.scopeIndex) {
        snapshot = { ...snapshot, scopeIndex: parsed };
        emit();
      }
    })
    .catch(() => {
      // Non-fatal in memory-only / restricted storage environments
    });
}

export function getRadarScopeIndex(): RadarScopeIndex {
  return snapshot.scopeIndex;
}

export function setRadarScopeIndex(next: RadarScopeIndex): void {
  userHasMutatedScope = true;
  if (snapshot.scopeIndex === next) return;
  snapshot = { ...snapshot, scopeIndex: next };
  emit();
  AsyncStorage.setItem(SCOPE_STORAGE_KEY, String(next)).catch(() => {
    // Non-fatal
  });
}

export function getRadarSelectedDateKey(): string | null {
  return snapshot.selectedDateKey;
}

export function setRadarSelectedDateKey(dateKey: string | null): void {
  if (snapshot.selectedDateKey === dateKey) return;
  snapshot = { ...snapshot, selectedDateKey: dateKey };
  emit();
}

export function useRadarScopeIndex(): RadarScopeIndex {
  return useSyncExternalStore(subscribe, getRadarScopeIndex);
}

export function useRadarSelectedDateKey(): string | null {
  return useSyncExternalStore(subscribe, getRadarSelectedDateKey);
}
