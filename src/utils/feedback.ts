import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

export type FeedbackKind =
  | 'love'
  | 'like'
  | 'cuadra'
  | 'dismiss'
  | 'untoggle'
  | 'milestone';

export interface FeedbackPreferences {
  hapticsEnabled: boolean;
}

export interface MilestoneBannerEvent {
  id: number;
  title: string;
  subtitle?: string;
  tone: 'accent' | 'going' | 'love';
}

const PREFS_STORAGE_KEY = 'radar-conciertos:feedback-prefs:v1';
const STREAK_WINDOW_MS = 8_000;
const STREAK_MILESTONES = new Set([5, 10, 20]);

let prefs: FeedbackPreferences = {
  hapticsEnabled: true,
};
let prefsLoaded = false;
const prefsListeners = new Set<() => void>();

let currentMilestone: MilestoneBannerEvent | null = null;
let milestoneSeq = 0;
let milestoneClearTimer: ReturnType<typeof setTimeout> | null = null;
const milestoneListeners = new Set<() => void>();

let streakCount = 0;
let lastStreakAt = 0;

function notifyPrefs(): void {
  for (const listener of prefsListeners) {
    listener();
  }
}

function notifyMilestone(): void {
  for (const listener of milestoneListeners) {
    listener();
  }
}

export function hydrateFeedbackPreferences(): void {
  if (prefsLoaded) return;
  prefsLoaded = true;
  AsyncStorage.getItem(PREFS_STORAGE_KEY)
    .then((raw) => {
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<FeedbackPreferences>;
      const next: FeedbackPreferences = {
        hapticsEnabled:
          typeof parsed.hapticsEnabled === 'boolean'
            ? parsed.hapticsEnabled
            : true,
      };
      if (next.hapticsEnabled !== prefs.hapticsEnabled) {
        prefs = next;
        notifyPrefs();
      }
    })
    .catch(() => {});
}

export function setFeedbackPreferences(
  patch: Partial<FeedbackPreferences>
): void {
  const next: FeedbackPreferences = {
    hapticsEnabled: patch.hapticsEnabled ?? prefs.hapticsEnabled,
  };
  if (next.hapticsEnabled === prefs.hapticsEnabled) {
    return;
  }
  prefs = next;
  notifyPrefs();
  AsyncStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next)).catch(() => {});
}

export function useFeedbackPreferences(): FeedbackPreferences {
  return useSyncExternalStore(
    (listener) => {
      hydrateFeedbackPreferences();
      prefsListeners.add(listener);
      return () => {
        prefsListeners.delete(listener);
      };
    },
    () => prefs
  );
}

export function useMilestoneBanner(): MilestoneBannerEvent | null {
  return useSyncExternalStore(
    (listener) => {
      milestoneListeners.add(listener);
      return () => {
        milestoneListeners.delete(listener);
      };
    },
    () => currentMilestone
  );
}

export function showMilestoneBanner(
  title: string,
  subtitle?: string,
  tone: MilestoneBannerEvent['tone'] = 'accent'
): void {
  if (milestoneClearTimer !== null) {
    clearTimeout(milestoneClearTimer);
  }
  milestoneSeq += 1;
  currentMilestone = { id: milestoneSeq, title, subtitle, tone };
  notifyMilestone();
  milestoneClearTimer = setTimeout(() => {
    milestoneClearTimer = null;
    currentMilestone = null;
    notifyMilestone();
  }, 2_400);
}

function triggerHaptic(kind: FeedbackKind): void {
  if (!prefs.hapticsEnabled || Platform.OS === 'web') return;

  try {
    switch (kind) {
      case 'love':
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
          () => {}
        );
        setTimeout(() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
            () => {}
          );
        }, 55);
        break;
      case 'like':
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
          () => {}
        );
        break;
      case 'cuadra':
      case 'milestone':
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        ).catch(() => {});
        break;
      case 'dismiss':
      case 'untoggle':
        void Haptics.selectionAsync().catch(() => {});
        break;
    }
  } catch {
    // Non-fatal on devices without haptics hardware
  }
}

/**
 * Triggers tactile haptic feedback and optional streak milestone banners
 * for calibration/intent actions (no UI audio SFX so music previews stay uninterrupted).
 */
export function triggerInteractionFeedback(
  kind: FeedbackKind,
  options?: { countTowardsStreak?: boolean }
): { streakCount: number; hitStreakMilestone: boolean } {
  hydrateFeedbackPreferences();

  let hitStreakMilestone = false;
  if (options?.countTowardsStreak) {
    const now = Date.now();
    if (now - lastStreakAt <= STREAK_WINDOW_MS) {
      streakCount += 1;
    } else {
      streakCount = 1;
    }
    lastStreakAt = now;
    if (STREAK_MILESTONES.has(streakCount)) {
      hitStreakMilestone = true;
    }
  }

  triggerHaptic(hitStreakMilestone ? 'milestone' : kind);

  if (hitStreakMilestone) {
    showMilestoneBanner(
      `Racha x${streakCount}`,
      'Tu radar está afinando rápido',
      'accent'
    );
    return { streakCount, hitStreakMilestone: true };
  }

  return { streakCount, hitStreakMilestone: false };
}

export function triggerLevelUpCelebration(level: number, title: string): void {
  hydrateFeedbackPreferences();
  triggerHaptic('milestone');
  showMilestoneBanner(
    `Nivel ${level} · ${title}`,
    'Tu radar conoce mejor tus gustos',
    'love'
  );
}
