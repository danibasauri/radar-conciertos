import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  DarkTheme,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { ArtistDetailScreen } from '../screens/ArtistDetailScreen';
import { FestivalsScreen } from '../screens/FestivalsScreen';
import { LocalFeedScreen } from '../screens/LocalFeedScreen';
import { MyArtistsScreen } from '../screens/MyArtistsScreen';
import { VenueDetailScreen } from '../screens/VenueDetailScreen';
import { VenuesScreen } from '../screens/VenuesScreen';
import { useAppState } from '../state/AppStateContext';
import { COLORS } from '../theme';

export type MainTabsParamList = {
  LocalFeed: undefined;
  MyArtists: undefined;
  Venues: undefined;
  Festivals: undefined;
};

export type RootStackParamList = {
  MainTabs: undefined;
  ArtistDetail: { artistId: string };
  VenueDetail: { venueId: string };
};

const Tab = createBottomTabNavigator<MainTabsParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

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

function MainTabsNavigator() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: {
          backgroundColor: COLORS.surface,
          borderTopColor: COLORS.border,
          height: 62,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarActiveTintColor: COLORS.accent,
        tabBarInactiveTintColor: COLORS.textSubtle,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
        tabBarIcon: ({ focused, color, size }) => {
          const iconMap: Record<
            keyof MainTabsParamList,
            [keyof typeof Ionicons.glyphMap, keyof typeof Ionicons.glyphMap]
          > = {
            LocalFeed: ['radio', 'radio-outline'],
            MyArtists: ['earth', 'earth-outline'],
            Venues: ['business', 'business-outline'],
            Festivals: ['sparkles', 'sparkles-outline'],
          };
          const [activeIcon, inactiveIcon] = iconMap[route.name];
          return (
            <Ionicons
              name={focused ? activeIcon : inactiveIcon}
              size={size}
              color={color}
            />
          );
        },
      })}
    >
      <Tab.Screen
        name="LocalFeed"
        component={LocalFeedScreen}
        options={{ title: 'Local' }}
      />
      <Tab.Screen
        name="MyArtists"
        component={MyArtistsScreen}
        options={{ title: 'Europa' }}
      />
      <Tab.Screen
        name="Venues"
        component={VenuesScreen}
        options={{ title: 'Salas' }}
      />
      <Tab.Screen
        name="Festivals"
        component={FestivalsScreen}
        options={{ title: 'Festivales' }}
      />
    </Tab.Navigator>
  );
}

export const AppNavigator: React.FC = () => {
  const { state } = useAppState();

  if (!state.ready) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator size="large" color={COLORS.accent} />
      </View>
    );
  }

  return (
    <NavigationContainer theme={NAV_THEME}>
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: COLORS.surface },
          headerTintColor: COLORS.text,
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: COLORS.bg },
        }}
      >
        <Stack.Screen
          name="MainTabs"
          component={MainTabsNavigator}
          options={{ headerShown: false }}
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

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
