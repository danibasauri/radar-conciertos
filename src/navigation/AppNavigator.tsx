import {
  createNavigationContainerRef,
  DarkTheme,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useSyncExternalStore } from 'react';
import { ArtistDetailScreen } from '../screens/ArtistDetailScreen';
import { EventDetailScreen } from '../screens/EventDetailScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { RadarScreen } from '../screens/RadarScreen';
import { SearchScreen } from '../screens/SearchScreen';
import { VenueDetailScreen } from '../screens/VenueDetailScreen';
import { COLORS } from '../theme';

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

const Stack = createNativeStackNavigator<RootStackParamList>();

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

let activeRouteSnapshot: ActiveRouteInfo = { name: 'Radar' };
const activeRouteListeners = new Set<() => void>();

function syncActiveRouteFromRef(): void {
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
 * so global overlays like `FloatingAudioPlayer` position cleanly above the Radar dock.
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

const NAV_THEME: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: COLORS.accent,
    background: COLORS.bg,
    card: COLORS.surface,
    text: COLORS.text,
    border: COLORS.border,
    notification: COLORS.love,
  },
};

export const AppNavigator: React.FC = () => {
  return (
    <NavigationContainer
      ref={navigationRef}
      theme={NAV_THEME}
      onReady={syncActiveRouteFromRef}
      onStateChange={syncActiveRouteFromRef}
    >
      <Stack.Navigator
        initialRouteName="Radar"
        screenOptions={{
          headerStyle: { backgroundColor: COLORS.surface },
          headerTintColor: COLORS.text,
          headerTitleStyle: { fontWeight: '700', fontSize: 16.5 },
          contentStyle: { backgroundColor: COLORS.bg },
          freezeOnBlur: true,
        }}
      >
        <Stack.Screen
          name="Radar"
          component={RadarScreen}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="Search"
          component={SearchScreen}
          options={{
            headerShown: false,
            animation: 'fade_from_bottom',
          }}
        />
        <Stack.Screen
          name="Profile"
          component={ProfileScreen}
          options={{ title: 'Mi Radar' }}
        />
        <Stack.Screen
          name="EventDetail"
          component={EventDetailScreen}
          options={{ title: 'Evento' }}
        />
        <Stack.Screen
          name="ArtistDetail"
          component={ArtistDetailScreen}
          options={{ title: 'Artista' }}
        />
        <Stack.Screen
          name="VenueDetail"
          component={VenueDetailScreen}
          options={{ title: 'Sala' }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
};
