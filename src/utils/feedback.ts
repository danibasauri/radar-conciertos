import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

export type FeedbackKind =
  | 'idol'
  | 'idol_charge'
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
  badge?: string;
  tone: 'accent' | 'going' | 'love';
  size?: 'compact' | 'large';
  durationMs?: number;
}

export type FirstActionKey = 'like' | 'love' | 'muted' | 'play';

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

// Once-only tracker for first-time educational toasts (never re-fires on untoggle/retoggle)
const triggeredFirstActions = new Set<FirstActionKey>();
let hasPlayedPreviewFlag = false;
const playFlagListeners = new Set<() => void>();

function notifyPlayFlag(): void {
  for (const listener of playFlagListeners) {
    listener();
  }
}

export function seedFirstActionToasts(alreadyCompleted: {
  like?: boolean;
  love?: boolean;
  muted?: boolean;
  play?: boolean;
}): void {
  triggeredFirstActions.clear();
  if (alreadyCompleted.like) triggeredFirstActions.add('like');
  if (alreadyCompleted.love) triggeredFirstActions.add('love');
  if (alreadyCompleted.muted) triggeredFirstActions.add('muted');
  if (alreadyCompleted.play) triggeredFirstActions.add('play');
  const nextPlayed = Boolean(alreadyCompleted.play);
  if (hasPlayedPreviewFlag !== nextPlayed) {
    hasPlayedPreviewFlag = nextPlayed;
    notifyPlayFlag();
  }
}

export function consumeFirstActionToast(key: FirstActionKey): boolean {
  if (triggeredFirstActions.has(key)) return false;
  triggeredFirstActions.add(key);
  if (key === 'play' && !hasPlayedPreviewFlag) {
    hasPlayedPreviewFlag = true;
    notifyPlayFlag();
  }
  return true;
}

/** Suppresses the first-play toast (e.g. when the Step 5 spotlight already explains Play) without marking Play as used. */
export function suppressFirstPlayToast(): void {
  triggeredFirstActions.add('play');
}

export function notifyFirstPlayPreview(): void {
  if (!hasPlayedPreviewFlag) {
    hasPlayedPreviewFlag = true;
    notifyPlayFlag();
  }
  if (!consumeFirstActionToast('play')) return;
  showMilestoneBanner(
    '¡Preview de audio!',
    'Útil para descubrir cómo suena un grupo al instante sin salir de la app',
    'accent',
    { size: 'compact', durationMs: 3_800 }
  );
}

export function useHasPlayedPreview(): boolean {
  return useSyncExternalStore(
    (listener) => {
      playFlagListeners.add(listener);
      return () => {
        playFlagListeners.delete(listener);
      };
    },
    () => hasPlayedPreviewFlag,
    () => hasPlayedPreviewFlag
  );
}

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

export function dismissMilestoneBanner(): void {
  if (milestoneClearTimer !== null) {
    clearTimeout(milestoneClearTimer);
    milestoneClearTimer = null;
  }
  if (currentMilestone !== null) {
    currentMilestone = null;
    notifyMilestone();
  }
}

export function showMilestoneBanner(
  title: string,
  subtitle?: string,
  tone: MilestoneBannerEvent['tone'] = 'accent',
  options?: { badge?: string; size?: 'compact' | 'large'; durationMs?: number }
): void {
  if (milestoneClearTimer !== null) {
    clearTimeout(milestoneClearTimer);
  }
  const size = options?.size ?? 'compact';
  const durationMs = options?.durationMs ?? (size === 'large' ? 4_800 : 2_600);
  milestoneSeq += 1;
  currentMilestone = {
    id: milestoneSeq,
    title,
    subtitle,
    badge: options?.badge,
    tone,
    size,
    durationMs,
  };
  notifyMilestone();
  milestoneClearTimer = setTimeout(() => {
    milestoneClearTimer = null;
    currentMilestone = null;
    notifyMilestone();
  }, durationMs);
}

function triggerHaptic(kind: FeedbackKind): void {
  if (!prefs.hapticsEnabled || Platform.OS === 'web') return;

  try {
    switch (kind) {
      case 'idol':
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(
          () => {}
        );
        setTimeout(() => {
          void Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success
          ).catch(() => {});
        }, 65);
        break;
      case 'idol_charge':
        void Haptics.selectionAsync().catch(() => {});
        break;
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

  triggerHaptic(kind);

  return { streakCount, hitStreakMilestone: false };
}

export function triggerLevelUpCelebration(
  level: number,
  title: string,
  traitSummary?: string
): void {
  hydrateFeedbackPreferences();
  triggerHaptic('milestone');
  showMilestoneBanner(
    title,
    traitSummary || 'Nuevo rasgo desbloqueado en tu retrato musical',
    'love',
    {
      badge: `RASGO DESBLOQUEADO · NIVEL ${level}`,
      size: 'large',
      durationMs: 5_000,
    }
  );
}
