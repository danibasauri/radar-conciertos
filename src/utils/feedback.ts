import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import {
  getSignalFaderSettings,
  type SignalFaderSettings,
} from '../state/faderSettings';
import type { ArtistStatus } from '../types';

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
  tone: 'accent' | 'going' | 'like' | 'love' | 'idol' | 'muted';
  size?: 'compact' | 'large';
  durationMs?: number;
}

export type FirstActionKey = 'like' | 'love' | 'idol' | 'muted' | 'play';

const PREFS_STORAGE_KEY = 'radar-conciertos:feedback-prefs:v1';

let prefs: FeedbackPreferences = {
  hapticsEnabled: true,
};
let suppressLegacyArtistHapticUntil = 0;

/**
 * Suppresses redundant legacy artist haptic from `AppStateContext` when the
 * vertical Signal Fader has already fired its calibrated clack on release.
 */
export function suppressNextArtistHaptic(durationMs = 180): void {
  suppressLegacyArtistHapticUntil = Date.now() + durationMs;
}

export function triggerFaderEngageHaptic(): void {
  if (!prefs.hapticsEnabled || Platform.OS === 'web') return;
  const fader = getSignalFaderSettings();
  if (fader.hapticMode === 'off') return;
  try {
    void Haptics.selectionAsync().catch(() => {});
  } catch {
    // Non-fatal
  }
}

export function triggerFaderNotchTick(): void {
  if (!prefs.hapticsEnabled || Platform.OS === 'web') return;
  const fader = getSignalFaderSettings();
  if (fader.hapticMode !== 'notches') return;
  try {
    void Haptics.selectionAsync().catch(() => {});
  } catch {
    // Non-fatal
  }
}

/**
 * Progressive mechanical "clack" haptic fired whenever the vertical Signal Fader
 * crosses into a new discrete level (`muted` / `neutral` / `like` / `love` / `idol`).
 */
export function triggerFaderStepHaptic(
  status: ArtistStatus,
  overrideSettings?: SignalFaderSettings
): void {
  if (!prefs.hapticsEnabled || Platform.OS === 'web') return;
  const fader = overrideSettings ?? getSignalFaderSettings();
  if (fader.hapticMode === 'off') return;

  const strength = fader.hapticStrength;
  try {
    if (status === 'neutral') {
      if (strength === 'strong') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
          () => {}
        );
      } else {
        void Haptics.selectionAsync().catch(() => {});
      }
      return;
    }

    if (status === 'muted') {
      if (strength === 'strong') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
          () => {}
        );
      } else if (strength === 'balanced') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(
          () => {}
        );
      } else {
        void Haptics.selectionAsync().catch(() => {});
      }
      return;
    }

    if (status === 'like') {
      if (strength === 'strong') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
          () => {}
        );
      } else if (strength === 'balanced') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
          () => {}
        );
      } else {
        void Haptics.selectionAsync().catch(() => {});
      }
      return;
    }

    if (status === 'love') {
      if (strength === 'strong') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(
          () => {}
        );
      } else if (strength === 'balanced') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
          () => {}
        );
      } else {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
          () => {}
        );
      }
      return;
    }

    // status === 'idol' (+3 peak clack + celebratory confirmation)
    if (strength === 'subtle') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
        () => {}
      );
      setTimeout(() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
          () => {}
        );
      }, 55);
    } else if (strength === 'strong') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(
        () => {}
      );
      setTimeout(() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(
          () => {}
        );
      }, 55);
      setTimeout(() => {
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        ).catch(() => {});
      }, 115);
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(
        () => {}
      );
      setTimeout(() => {
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success
        ).catch(() => {});
      }, 60);
    }
  } catch {
    // Non-fatal on devices without haptics hardware
  }
}
let prefsLoaded = false;
let prefsTouchedByUser = false;
const prefsListeners = new Set<() => void>();

let currentMilestone: MilestoneBannerEvent | null = null;
let milestoneSeq = 0;
let milestoneClearTimer: ReturnType<typeof setTimeout> | null = null;
const milestoneListeners = new Set<() => void>();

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
  idol?: boolean;
  muted?: boolean;
  play?: boolean;
}): void {
  triggeredFirstActions.clear();
  if (alreadyCompleted.like) triggeredFirstActions.add('like');
  if (alreadyCompleted.love) triggeredFirstActions.add('love');
  if (alreadyCompleted.idol) triggeredFirstActions.add('idol');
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
    { size: 'compact', durationMs: 6_500 }
  );
}

function subscribePlayFlag(listener: () => void): () => void {
  playFlagListeners.add(listener);
  return () => {
    playFlagListeners.delete(listener);
  };
}

function getPlayFlagSnapshot(): boolean {
  return hasPlayedPreviewFlag;
}

export function useHasPlayedPreview(): boolean {
  return useSyncExternalStore(
    subscribePlayFlag,
    getPlayFlagSnapshot,
    getPlayFlagSnapshot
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
      if (!raw || prefsTouchedByUser) return;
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
  prefsTouchedByUser = true;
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

function subscribePrefs(listener: () => void): () => void {
  hydrateFeedbackPreferences();
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

function getPrefsSnapshot(): FeedbackPreferences {
  return prefs;
}

export function useFeedbackPreferences(): FeedbackPreferences {
  return useSyncExternalStore(subscribePrefs, getPrefsSnapshot, getPrefsSnapshot);
}

function subscribeMilestone(listener: () => void): () => void {
  milestoneListeners.add(listener);
  return () => {
    milestoneListeners.delete(listener);
  };
}

function getMilestoneSnapshot(): MilestoneBannerEvent | null {
  return currentMilestone;
}

export function useMilestoneBanner(): MilestoneBannerEvent | null {
  return useSyncExternalStore(
    subscribeMilestone,
    getMilestoneSnapshot,
    getMilestoneSnapshot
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
  if (
    (kind === 'idol' ||
      kind === 'love' ||
      kind === 'like' ||
      kind === 'dismiss' ||
      kind === 'untoggle') &&
    Date.now() < suppressLegacyArtistHapticUntil
  ) {
    return;
  }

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
 * Triggers tactile haptic feedback for calibration/intent actions
 * (no UI audio SFX so music previews stay uninterrupted).
 */
export function triggerInteractionFeedback(
  kind: FeedbackKind,
  _options?: { countTowardsStreak?: boolean }
): void {
  hydrateFeedbackPreferences();
  triggerHaptic(kind);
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
    'accent',
    {
      badge: `RASGO DESBLOQUEADO · NIVEL ${level}`,
      size: 'large',
      durationMs: 5_000,
    }
  );
}
