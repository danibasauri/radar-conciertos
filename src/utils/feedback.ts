import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioSource,
} from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useSyncExternalStore } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

export type FeedbackKind =
  | 'love'
  | 'like'
  | 'cuadra'
  | 'dismiss'
  | 'follow'
  | 'untoggle'
  | 'milestone';

export interface FeedbackPreferences {
  hapticsEnabled: boolean;
  soundEnabled: boolean;
}

export interface MilestoneBannerEvent {
  id: number;
  title: string;
  subtitle?: string;
  tone: 'accent' | 'going' | 'love';
}

const PREFS_STORAGE_KEY = 'radar-conciertos:feedback-prefs:v1';
const SFX_IDLE_RELEASE_MS = 6_000;
const SFX_VOLUME = 0.38;
const STREAK_WINDOW_MS = 8_000;
const STREAK_MILESTONES = new Set([5, 10, 20]);

const POP_SOUNDS: AudioSource[] = [
  require('../../assets/sfx/pop_0.wav'),
  require('../../assets/sfx/pop_1.wav'),
  require('../../assets/sfx/pop_2.wav'),
  require('../../assets/sfx/pop_3.wav'),
  require('../../assets/sfx/pop_4.wav'),
];
const LOVE_SOUND: AudioSource = require('../../assets/sfx/love.wav');
const CUADRA_SOUND: AudioSource = require('../../assets/sfx/cuadra.wav');
const DISMISS_SOUND: AudioSource = require('../../assets/sfx/dismiss.wav');
const MILESTONE_SOUND: AudioSource = require('../../assets/sfx/milestone.wav');

let prefs: FeedbackPreferences = {
  hapticsEnabled: true,
  soundEnabled: true,
};
let prefsLoaded = false;
const prefsListeners = new Set<() => void>();

let currentMilestone: MilestoneBannerEvent | null = null;
let milestoneSeq = 0;
let milestoneClearTimer: ReturnType<typeof setTimeout> | null = null;
const milestoneListeners = new Set<() => void>();

let streakCount = 0;
let lastStreakAt = 0;

let sfxPlayer: AudioPlayer | null = null;
let sfxReleaseTimer: ReturnType<typeof setTimeout> | null = null;
let sfxAudioModeSet = false;
let appStateSubscribed = false;
let previewPlayingCheck: (() => boolean) | null = null;

/**
 * Registered by AudioPreviewProvider so subtle UI sounds automatically stay quiet
 * while a 30s song preview is playing (haptics and visual feedback still run).
 */
export function registerPreviewPlayingCheck(check: () => boolean): () => void {
  previewPlayingCheck = check;
  return () => {
    if (previewPlayingCheck === check) {
      previewPlayingCheck = null;
    }
  };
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
        soundEnabled:
          typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      };
      if (
        next.hapticsEnabled !== prefs.hapticsEnabled ||
        next.soundEnabled !== prefs.soundEnabled
      ) {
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
    soundEnabled: patch.soundEnabled ?? prefs.soundEnabled,
  };
  if (
    next.hapticsEnabled === prefs.hapticsEnabled &&
    next.soundEnabled === prefs.soundEnabled
  ) {
    return;
  }
  prefs = next;
  notifyPrefs();
  if (!next.soundEnabled) {
    releaseSfxPlayer();
  }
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

export function releaseSfxPlayer(): void {
  if (sfxReleaseTimer !== null) {
    clearTimeout(sfxReleaseTimer);
    sfxReleaseTimer = null;
  }
  const existing = sfxPlayer;
  sfxPlayer = null;
  if (!existing) return;
  try {
    existing.pause();
  } catch {
    // ignore
  }
  try {
    existing.release();
  } catch {
    try {
      existing.remove();
    } catch {
      // ignore
    }
  }
}

function ensureAppStateListener(): void {
  if (appStateSubscribed) return;
  appStateSubscribed = true;
  AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (nextState !== 'active') {
      releaseSfxPlayer();
    }
  });
}

function scheduleSfxRelease(): void {
  if (sfxReleaseTimer !== null) {
    clearTimeout(sfxReleaseTimer);
  }
  sfxReleaseTimer = setTimeout(() => {
    sfxReleaseTimer = null;
    releaseSfxPlayer();
  }, SFX_IDLE_RELEASE_MS);
}

function playSfxSource(source: AudioSource): void {
  if (!prefs.soundEnabled) return;
  if (previewPlayingCheck?.()) return;

  ensureAppStateListener();

  try {
    // Use mixWithOthers so short UI chimes never pause Spotify/music in background
    if (!sfxAudioModeSet && Platform.OS !== 'web') {
      sfxAudioModeSet = true;
      void setAudioModeAsync({
        playsInSilentMode: false,
        interruptionMode: 'mixWithOthers',
        allowsRecording: false,
        shouldPlayInBackground: false,
        shouldRouteThroughEarpiece: false,
      }).catch(() => {});
    }

    if (!sfxPlayer) {
      // Very large updateInterval so Android BaseAudioPlayer coroutine sleeps idly until release
      sfxPlayer = createAudioPlayer(source, { updateInterval: 60_000 });
      sfxPlayer.volume = SFX_VOLUME;
      sfxPlayer.play();
    } else {
      sfxPlayer.replace(source);
      sfxPlayer.volume = SFX_VOLUME;
      sfxPlayer.play();
    }
    scheduleSfxRelease();
  } catch {
    // Non-fatal on unsupported platforms or audio busy
  }
}

/** Called by AudioPreviewContext when it switches audio mode back after a preview stops. */
export function markSfxAudioModeDirty(): void {
  sfxAudioModeSet = false;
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
      case 'follow':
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
 * Triggers tactile haptic + subtle marimba SFX + optional streak escalation
 * for calibration/intent actions.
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
    playSfxSource(MILESTONE_SOUND);
    showMilestoneBanner(
      `Racha x${streakCount}`,
      'Tu radar está afinando rápido',
      'accent'
    );
    return { streakCount, hitStreakMilestone: true };
  }

  switch (kind) {
    case 'love':
      playSfxSource(LOVE_SOUND);
      break;
    case 'cuadra':
      playSfxSource(CUADRA_SOUND);
      break;
    case 'like':
    case 'follow': {
      const stepIdx = Math.min(
        POP_SOUNDS.length - 1,
        Math.max(0, (streakCount > 0 ? streakCount - 1 : 0))
      );
      playSfxSource(POP_SOUNDS[stepIdx]);
      break;
    }
    case 'dismiss':
      playSfxSource(DISMISS_SOUND);
      break;
    case 'milestone':
      playSfxSource(MILESTONE_SOUND);
      break;
    case 'untoggle':
      break;
  }

  return { streakCount, hitStreakMilestone: false };
}

export function triggerLevelUpCelebration(level: number, title: string): void {
  hydrateFeedbackPreferences();
  triggerHaptic('milestone');
  playSfxSource(MILESTONE_SOUND);
  showMilestoneBanner(
    `Nivel ${level} · ${title}`,
    'Tu radar conoce mejor tus gustos',
    'love'
  );
}
