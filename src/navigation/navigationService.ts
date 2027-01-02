import {
  createNavigationContainerRef,
  type NavigatorScreenParams,
} from '@react-navigation/native';
import { useSyncExternalStore } from 'react';

export type DetailStackParamList = {
  EventDetail: { eventId: string; forDay?: string };
  ArtistDetail: { artistId: string; fallbackName?: string };
  VenueDetail: { venueId: string };
};

export type RadarStackParamList = {
  RadarHome: undefined;
} & DetailStackParamList;

export type SearchStackParamList = {
  SearchHome: undefined;
} & DetailStackParamList;

export type PlansStackParamList = {
  PlansHome: undefined;
} & DetailStackParamList;

export type ProfileStackParamList = {
  ProfileHome: undefined;
  ProfileArtists: { initialTab?: 'idol' | 'love' | 'like' | 'muted' } | undefined;
} & DetailStackParamList;

export type MainTabParamList = {
  Radar: NavigatorScreenParams<RadarStackParamList> | undefined;
  Search: NavigatorScreenParams<SearchStackParamList> | undefined;
  Plans: NavigatorScreenParams<PlansStackParamList> | undefined;
  Profile: NavigatorScreenParams<ProfileStackParamList> | undefined;
};

export type RootStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  Calendar: { initialDateKey?: string } | undefined;
} & DetailStackParamList;

export type ActiveRouteName =
  | keyof RootStackParamList
  | keyof MainTabParamList
  | 'RadarHome'
  | 'SearchHome'
  | 'PlansHome'
  | 'ProfileHome'
  | 'ProfileArtists';

export interface ActiveRouteInfo {
  readonly name: ActiveRouteName | undefined;
  readonly artistId?: string;
}

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

let activeRouteSnapshot: ActiveRouteInfo = { name: 'RadarHome' };
const activeRouteListeners = new Set<() => void>();

export function syncActiveRouteFromRef(): void {
  if (!navigationRef.isReady()) return;
  const route = navigationRef.getCurrentRoute();
  const nextName = route?.name as ActiveRouteName | undefined;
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
 * Lightweight subscription to the active leaf route name (and artistId on ArtistDetail)
 * so global overlays like `MiniPlayer` dock cleanly above the persistent bottom tab bar
 * (and glide down only on full-screen modals like `Calendar`).
 */
export function useActiveRouteInfo(): ActiveRouteInfo {
  return useSyncExternalStore(subscribeActiveRoute, getActiveRouteSnapshot);
}

export function navigateToRadar(): boolean {
  if (!navigationRef.isReady()) return false;
  if (navigationRef.getCurrentRoute()?.name === 'RadarHome') return false;
  navigationRef.navigate('MainTabs', {
    screen: 'Radar',
    params: { screen: 'RadarHome' },
  });
  return true;
}

export function navigateToArtist(artistId: string, fallbackName?: string): void {
  if (!navigationRef.isReady()) return;
  const current = navigationRef.getCurrentRoute();
  const currentParams = current?.params as { artistId?: string } | undefined;
  if (current?.name === 'ArtistDetail' && currentParams?.artistId === artistId) {
    return;
  }
  const detailParams = {
    artistId,
    ...(fallbackName ? { fallbackName } : {}),
  };
  if (current?.name === 'Calendar') {
    navigationRef.navigate('MainTabs', {
      screen: 'Radar',
      params: { screen: 'ArtistDetail', params: detailParams },
    });
    return;
  }
  navigationRef.navigate('ArtistDetail', detailParams);
}
