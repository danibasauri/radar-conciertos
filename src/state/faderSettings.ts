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
  instant: 100,
  balanced: 155,
};

/**
 * Locked production Signal Fader configuration:
 * - Icon: Ampli (`vu-pyramid`)
 * - Style: 5-row panel (`panel`)
 * - Placement: centered HUD (`center`)
 * - Step distance: medium (`34 px`)
 * - Haptics: clack only on discrete stops (`clack_only`), strong intensity (`strong`)
 * - Hold activation in lists: `100 ms` (`0 ms` in MiniPlayer)
 */
export const DEFAULT_FADER_SETTINGS: SignalFaderSettings = {
  stepPreset: 'medium',
  hapticMode: 'clack_only',
  hapticStrength: 'strong',
  activationSpeed: 'instant',
  iconStyle: 'vu-pyramid',
  visualStyle: 'panel',
  placement: 'center',
};

let currentSettings: SignalFaderSettings = DEFAULT_FADER_SETTINGS;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Settings are locked to `DEFAULT_FADER_SETTINGS` now that calibration is finalized.
 * Kept as a clean no-op so existing boot call sites stay stable and ignore stale sandbox storage.
 */
export function hydrateSignalFaderSettings(): void {}

export function getSignalFaderSettings(): SignalFaderSettings {
  return currentSettings;
}

export function setSignalFaderSettings(
  patch: Partial<SignalFaderSettings>
): void {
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

function getSignalIconStyleSnapshot(): SignalIconStyle {
  return currentSettings.iconStyle;
}

/**
 * Narrow selector strictly for `iconStyle` so the ~30–50 mounted `SignalBarsIcon`
 * instances never re-render when unrelated fader settings change.
 */
export function useSignalIconStyle(): SignalIconStyle {
  return useSyncExternalStore(
    subscribe,
    getSignalIconStyleSnapshot,
    getSignalIconStyleSnapshot
  );
}
