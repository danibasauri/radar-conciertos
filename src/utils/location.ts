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

/**
 * Detects the device's foreground location with low-power city-level accuracy
 * and a safe fallback to Basauri. Reuses the previous city name when coordinates
 * barely moved (< 1 km) to avoid unnecessary reverse-geocoding requests.
 */
export async function detectUserLocation(
  fallback: UserLocation = BASAURI_HOME_LOCATION,
  previousLocation?: UserLocation
): Promise<LocationDetectionResult> {
  try {
    if (Platform.OS === 'web') {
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

    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      return {
        location: fallback,
        source: 'fallback',
        permissionDenied: true,
      };
    }

    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: 60 * 60 * 1000,
      requiredAccuracy: 3000,
    });

    const position =
      lastKnown ??
      (await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Low,
      }));

    if (!position?.coords) {
      return { location: fallback, source: 'fallback' };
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
    return { location: fallback, source: 'fallback' };
  }
}
