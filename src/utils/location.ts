import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { haversineDistanceKm } from '../scoring';
import type { UserLocation } from '../types';

export const BASAURI_HOME_LOCATION: UserLocation = {
  city: 'Basauri',
  lat: 43.2369,
  lng: -2.8858,
};

export interface LocationDetectionResult {
  location: UserLocation;
  source: 'gps' | 'fallback';
  permissionDenied?: boolean;
}

function getWebPosition(timeoutMs = 7000): Promise<{ lat: number; lng: number } | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.geolocation ||
    typeof navigator.geolocation.getCurrentPosition !== 'function'
  ) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
      },
      () => resolve(null),
      {
        enableHighAccuracy: false,
        timeout: timeoutMs,
        maximumAge: 10 * 60 * 1000,
      }
    );
  });
}

async function resolveCityName(
  lat: number,
  lng: number,
  fallbackCity: string
): Promise<string> {
  try {
    const places = await Location.reverseGeocodeAsync({
      latitude: lat,
      longitude: lng,
    });
    const first = places[0];
    const city =
      first?.city ||
      first?.subregion ||
      first?.district ||
      first?.region ||
      fallbackCity;
    return city.trim() || fallbackCity;
  } catch {
    return fallbackCity;
  }
}

const NATIVE_POSITION_TIMEOUT_MS = 8_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);
    promise
      .then((value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      });
  });
}

/**
 * Detects the device's foreground location with low-power city-level accuracy
 * and a safe fallback to Basauri. Reuses the previous city name when coordinates
 * barely moved (< 1 km) to avoid unnecessary reverse-geocoding requests.
 * When `options.silent` is true, checks existing permission without prompting.
 */
export async function detectUserLocation(
  fallback: UserLocation = BASAURI_HOME_LOCATION,
  previousLocation?: UserLocation,
  options?: { silent?: boolean }
): Promise<LocationDetectionResult> {
  try {
    if (Platform.OS === 'web') {
      if (options?.silent) {
        return { location: previousLocation ?? fallback, source: previousLocation ? 'gps' : 'fallback' };
      }
      const coords = await getWebPosition();
      if (!coords) {
        return { location: fallback, source: 'fallback' };
      }
      const lat = Math.round(coords.lat * 10000) / 10000;
      const lng = Math.round(coords.lng * 10000) / 10000;
      const city =
        previousLocation &&
        haversineDistanceKm(previousLocation, { lat, lng }) < 1
          ? previousLocation.city
          : await resolveCityName(lat, lng, fallback.city);
      return {
        location: { city, lat, lng },
        source: 'gps',
      };
    }

    const permission = options?.silent
      ? await Location.getForegroundPermissionsAsync()
      : await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      return {
        location: previousLocation ?? fallback,
        source: previousLocation ? 'gps' : 'fallback',
        permissionDenied: permission.status === 'denied',
      };
    }

    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: 60 * 60 * 1000,
      requiredAccuracy: 3000,
    });

    const position =
      lastKnown ??
      (await withTimeout(
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Low,
        }),
        NATIVE_POSITION_TIMEOUT_MS
      ));

    if (!position?.coords) {
      return {
        location: previousLocation ?? fallback,
        source: previousLocation ? 'gps' : 'fallback',
      };
    }

    const lat = Math.round(position.coords.latitude * 10000) / 10000;
    const lng = Math.round(position.coords.longitude * 10000) / 10000;
    const city =
      previousLocation &&
      haversineDistanceKm(previousLocation, { lat, lng }) < 1
        ? previousLocation.city
        : await resolveCityName(lat, lng, fallback.city);

    return {
      location: { city, lat, lng },
      source: 'gps',
    };
  } catch {
    return {
      location: previousLocation ?? fallback,
      source: previousLocation ? 'gps' : 'fallback',
    };
  }
}
