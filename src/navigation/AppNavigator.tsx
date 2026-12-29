import {
  createNavigationContainerRef,
  DarkTheme,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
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
  ArtistDetail: { artistId: string };
  VenueDetail: { venueId: string };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

export function navigateToRadar(): boolean {
  if (!navigationRef.isReady()) return false;
  if (navigationRef.getCurrentRoute()?.name === 'Radar') return false;
  navigationRef.navigate('Radar');
  return true;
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
    <NavigationContainer ref={navigationRef} theme={NAV_THEME}>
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
          options={{ title: 'Mi Perfil' }}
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
