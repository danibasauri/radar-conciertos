import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

export type FaderStepPreset = 'short' | 'medium' | 'long';
export type FaderHapticMode = 'notches' | 'clack_only' | 'off';
export type FaderHapticStrength = 'subtle' | 'balanced' | 'strong';
export type FaderActivationSpeed = 'instant' | 'balanced';
export type SignalIconStyle = 'vu-uniform' | 'vu-pyramid' | 'column-meter';
export type FaderVisualStyle = 'panel' | 'drum';
export type FaderPlacement = 'center' | 'side';

export interface SignalFaderSettings {
  readonly stepPreset: FaderStepPreset;
  readonly hapticMode: FaderHapticMode;
  readonly hapticStrength: FaderHapticStrength;
  readonly activationSpeed: FaderActivationSpeed;
  readonly iconStyle: SignalIconStyle;
  readonly visualStyle: FaderVisualStyle;
  readonly placement: FaderPlacement;
}

export const FADER_STEP_PX: Record<FaderStepPreset, number> = {
  short: 24,
  medium: 34,
  long: 46,
};

export const FADER_ACTIVATION_DELAY_MS: Record<FaderActivationSpeed, number> = {
  instant: 95,
  balanced: 155,
};

export const DEFAULT_FADER_SETTINGS: SignalFaderSettings = {
  stepPreset: 'medium',
  hapticMode: 'notches',
  hapticStrength: 'balanced',
  activationSpeed: 'instant',
  iconStyle: 'vu-uniform',
  visualStyle: 'drum',
  placement: 'center',
};

const STORAGE_KEY = 'radar-conciertos:signal-fader-settings:v1';

let currentSettings: SignalFaderSettings = DEFAULT_FADER_SETTINGS;
let hydrated = false;
let touchedByUser = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function hydrateSignalFaderSettings(): void {
  if (hydrated) return;
  hydrated = true;
  AsyncStorage.getItem(STORAGE_KEY)
    .then((raw) => {
      if (!raw || touchedByUser) return;
      const parsed = JSON.parse(raw) as Partial<SignalFaderSettings>;
      const next: SignalFaderSettings = {
        stepPreset:
          parsed.stepPreset === 'short' ||
          parsed.stepPreset === 'medium' ||
          parsed.stepPreset === 'long'
            ? parsed.stepPreset
            : DEFAULT_FADER_SETTINGS.stepPreset,
        hapticMode:
          parsed.hapticMode === 'notches' ||
          parsed.hapticMode === 'clack_only' ||
          parsed.hapticMode === 'off'
            ? parsed.hapticMode
            : DEFAULT_FADER_SETTINGS.hapticMode,
        hapticStrength:
          parsed.hapticStrength === 'subtle' ||
          parsed.hapticStrength === 'balanced' ||
          parsed.hapticStrength === 'strong'
            ? parsed.hapticStrength
            : DEFAULT_FADER_SETTINGS.hapticStrength,
        activationSpeed:
          parsed.activationSpeed === 'instant' ||
          parsed.activationSpeed === 'balanced'
            ? parsed.activationSpeed
            : DEFAULT_FADER_SETTINGS.activationSpeed,
        iconStyle:
          parsed.iconStyle === 'vu-uniform' ||
          parsed.iconStyle === 'vu-pyramid' ||
          parsed.iconStyle === 'column-meter'
            ? parsed.iconStyle
            : DEFAULT_FADER_SETTINGS.iconStyle,
        visualStyle:
          parsed.visualStyle === 'panel' || parsed.visualStyle === 'drum'
            ? parsed.visualStyle
            : DEFAULT_FADER_SETTINGS.visualStyle,
        placement:
          parsed.placement === 'center' || parsed.placement === 'side'
            ? parsed.placement
            : DEFAULT_FADER_SETTINGS.placement,
      };
      currentSettings = next;
      notify();
    })
    .catch(() => {});
}

export function getSignalFaderSettings(): SignalFaderSettings {
  return currentSettings;
}

export function setSignalFaderSettings(
  patch: Partial<SignalFaderSettings>
): void {
  touchedByUser = true;
  const next: SignalFaderSettings = {
    ...currentSettings,
    ...patch,
  };
  if (
    next.stepPreset === currentSettings.stepPreset &&
    next.hapticMode === currentSettings.hapticMode &&
    next.hapticStrength === currentSettings.hapticStrength &&
    next.activationSpeed === currentSettings.activationSpeed &&
    next.iconStyle === currentSettings.iconStyle &&
    next.visualStyle === currentSettings.visualStyle &&
    next.placement === currentSettings.placement
  ) {
    return;
  }
  currentSettings = next;
  notify();
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
}

function subscribe(listener: () => void): () => void {
  hydrateSignalFaderSettings();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSignalFaderSettings(): SignalFaderSettings {
  return useSyncExternalStore(
    subscribe,
    getSignalFaderSettings,
    getSignalFaderSettings
  );
}
