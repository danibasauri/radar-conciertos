import { createNavigationContainerRef } from '@react-navigation/native';
import { useSyncExternalStore } from 'react';

export type RootStackParamList = {
  Radar: undefined;
  Search: undefined;
  Profile: undefined;
  EventDetail: { eventId: string; forDay?: string };
  ArtistDetail: { artistId: string; fallbackName?: string };
  VenueDetail: { venueId: string };
};

export interface ActiveRouteInfo {
  readonly name: keyof RootStackParamList | undefined;
  readonly artistId?: string;
}

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

let activeRouteSnapshot: ActiveRouteInfo = { name: 'Radar' };
const activeRouteListeners = new Set<() => void>();

export function syncActiveRouteFromRef(): void {
  if (!navigationRef.isReady()) return;
  const route = navigationRef.getCurrentRoute();
  const nextName = route?.name as keyof RootStackParamList | undefined;
  const params = route?.params as { artistId?: string } | undefined;
  const nextArtistId =
    nextName === 'ArtistDetail' ? params?.artistId : undefined;
  if (
    activeRouteSnapshot.name === nextName &&
    activeRouteSnapshot.artistId === nextArtistId
  ) {
    return;
  }
  activeRouteSnapshot = { name: nextName, artistId: nextArtistId };
  for (const listener of activeRouteListeners) {
    listener();
  }
}

function subscribeActiveRoute(listener: () => void): () => void {
  activeRouteListeners.add(listener);
  return () => {
    activeRouteListeners.delete(listener);
  };
}

function getActiveRouteSnapshot(): ActiveRouteInfo {
  return activeRouteSnapshot;
}

/**
 * Lightweight subscription to the active stack route name (and artistId on ArtistDetail)
 * so global overlays like `FloatingAudioPlayer` position cleanly above the Radar dock
 * without importing `AppNavigator` (avoiding Screen <-> Player <-> Navigator cycles).
 */
export function useActiveRouteInfo(): ActiveRouteInfo {
  return useSyncExternalStore(subscribeActiveRoute, getActiveRouteSnapshot);
}

export function navigateToRadar(): boolean {
  if (!navigationRef.isReady()) return false;
  if (navigationRef.getCurrentRoute()?.name === 'Radar') return false;
  navigationRef.navigate('Radar');
  return true;
}

export function navigateToArtist(artistId: string, fallbackName?: string): void {
  if (!navigationRef.isReady()) return;
  const current = navigationRef.getCurrentRoute();
  const currentParams = current?.params as { artistId?: string } | undefined;
  if (current?.name === 'ArtistDetail' && currentParams?.artistId === artistId) {
    return;
  }
  navigationRef.navigate('ArtistDetail', {
    artistId,
    ...(fallbackName ? { fallbackName } : {}),
  });
}
