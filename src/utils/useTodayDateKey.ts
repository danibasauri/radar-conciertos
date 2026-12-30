import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { getTodayDateKey } from './format';

let currentTodayKey = getTodayDateKey();
const listeners = new Set<() => void>();
let midnightTimer: ReturnType<typeof setTimeout> | null = null;
let appStateSub: { remove: () => void } | null = null;

function notifyIfDateChanged(): void {
  const next = getTodayDateKey();
  if (next === currentTodayKey) return;
  currentTodayKey = next;
  for (const listener of Array.from(listeners)) {
    listener();
  }
}

function scheduleNextMidnightCheck(): void {
  if (midnightTimer !== null) {
    clearTimeout(midnightTimer);
    midnightTimer = null;
  }
  const now = new Date();
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    2
  );
  const delayMs = Math.max(1_000, nextMidnight.getTime() - now.getTime());
  midnightTimer = setTimeout(() => {
    midnightTimer = null;
    notifyIfDateChanged();
    if (listeners.size > 0) {
      scheduleNextMidnightCheck();
    }
  }, delayMs);
}

function startTracking(): void {
  notifyIfDateChanged();
  scheduleNextMidnightCheck();
  if (!appStateSub && typeof AppState?.addEventListener === 'function') {
    appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        notifyIfDateChanged();
        scheduleNextMidnightCheck();
      }
    });
  }
}

function stopTracking(): void {
  if (midnightTimer !== null) {
    clearTimeout(midnightTimer);
    midnightTimer = null;
  }
  if (appStateSub) {
    appStateSub.remove();
    appStateSub = null;
  }
}

function subscribeTodayDateKey(listener: () => void): () => void {
  const wasEmpty = listeners.size === 0;
  listeners.add(listener);
  if (wasEmpty) {
    startTracking();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopTracking();
    }
  };
}

function getTodayDateKeySnapshot(): string {
  return currentTodayKey;
}

/**
 * Reactive `YYYY-MM-DD` local date key shared across all screens.
 * Automatically rolls over at local midnight and whenever the app returns
 * to the foreground, so "Hoy" never stays frozen on yesterday.
 */
export function useTodayDateKey(): string {
  return useSyncExternalStore(
    subscribeTodayDateKey,
    getTodayDateKeySnapshot,
    getTodayDateKeySnapshot
  );
}
