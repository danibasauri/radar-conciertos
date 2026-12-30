import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

/**
 * Human-readable app version (matches `app.json` -> `expo.version`) and a short
 * JS release tag bumped on significant OTA releases so you can verify at a glance
 * in Profile -> Settings which JS bundle is running on the device.
 */
export const APP_VERSION = '0.3.0';
export const JS_RELEASE_TAG = '2026-12-30.4';

export type TunerRuntimeMode =
  | 'proxy_ready'
  | 'proxy_missing_token'
  | 'direct_dev'
  | 'mock';

export interface AppRuntimeVersionInfo {
  appVersion: string;
  jsReleaseTag: string;
  runtimeVersion: string;
  channel: string;
  updateIdShort: string | null;
  updateCreatedAt: string | null;
  isEmbeddedLaunch: boolean;
  otaCheckSupported: boolean;
  tunerMode: TunerRuntimeMode;
}

export function getTunerRuntimeMode(): TunerRuntimeMode {
  const proxyUrl = process.env.EXPO_PUBLIC_TUNER_PROXY_URL?.trim();
  const proxyToken = process.env.EXPO_PUBLIC_TUNER_PROXY_TOKEN?.trim();
  if (proxyUrl) {
    return proxyToken ? 'proxy_ready' : 'proxy_missing_token';
  }
  const directKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim();
  if (directKey) {
    return 'direct_dev';
  }
  return 'mock';
}

export function formatShortTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return date.toLocaleString('es-ES', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function getAppRuntimeVersionInfo(): AppRuntimeVersionInfo {
  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
  let runtimeVersion = APP_VERSION;
  let channel = isDev ? 'dev' : 'local';
  let updateIdShort: string | null = null;
  let updateCreatedAt: string | null = null;
  let isEmbeddedLaunch = true;
  let otaCheckSupported = false;

  if (Platform.OS !== 'web') {
    try {
      if (Updates.runtimeVersion) {
        runtimeVersion = Updates.runtimeVersion;
      }
      if (Updates.channel) {
        channel = Updates.channel;
      }
      if (Updates.updateId) {
        updateIdShort = Updates.updateId.slice(0, 8);
      }
      if (Updates.createdAt instanceof Date) {
        updateCreatedAt = Updates.createdAt.toISOString();
      }
      isEmbeddedLaunch = Boolean(Updates.isEmbeddedLaunch);
      otaCheckSupported = Boolean(Updates.isEnabled) && !isDev;
    } catch {
      // Non-fatal in test or non-Expo-Updates environments
    }
  }

  return {
    appVersion: APP_VERSION,
    jsReleaseTag: JS_RELEASE_TAG,
    runtimeVersion,
    channel,
    updateIdShort,
    updateCreatedAt,
    isEmbeddedLaunch,
    otaCheckSupported,
    tunerMode: getTunerRuntimeMode(),
  };
}

export type OtaUpdateResult =
  | { status: 'up_to_date'; message: string }
  | { status: 'reloading'; message: string }
  | { status: 'unsupported'; message: string }
  | { status: 'error'; message: string };

export async function checkAndApplyOtaUpdate(
  onProgress?: (message: string) => void
): Promise<OtaUpdateResult> {
  const isDev = typeof __DEV__ !== 'undefined' && __DEV__;
  if (Platform.OS === 'web' || isDev || !Updates.isEnabled) {
    return {
      status: 'unsupported',
      message: 'Las actualizaciones OTA solo están activas en builds preview/producción.',
    };
  }

  try {
    onProgress?.('Comprobando actualizaciones OTA…');
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) {
      return {
        status: 'up_to_date',
        message: 'Ya tienes la última actualización instalada.',
      };
    }

    onProgress?.('Descargando nueva versión…');
    const fetched = await Updates.fetchUpdateAsync();
    if (!fetched.isNew) {
      return {
        status: 'up_to_date',
        message: 'Ya tienes la última actualización instalada.',
      };
    }

    onProgress?.('Aplicando actualización y reiniciando…');
    await Updates.reloadAsync();
    return {
      status: 'reloading',
      message: 'Actualización aplicada.',
    };
  } catch (err) {
    return {
      status: 'error',
      message:
        err instanceof Error && err.message
          ? `No se pudo comprobar OTA: ${err.message}`
          : 'No se pudo comprobar si hay actualizaciones.',
    };
  }
}
