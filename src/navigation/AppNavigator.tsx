import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  DarkTheme,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArtistDetailScreen } from '../screens/ArtistDetailScreen';
import { CalendarScreen } from '../screens/CalendarScreen';
import { EventDetailScreen } from '../screens/EventDetailScreen';
import { PlansScreen } from '../screens/PlansScreen';
import { ProfileArtistsScreen } from '../screens/ProfileArtistsScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { RadarScreen } from '../screens/RadarScreen';
import { SearchScreen } from '../screens/SearchScreen';
import { VenueDetailScreen } from '../screens/VenueDetailScreen';
import { COLORS, FONT_FAMILIES, LAYOUT } from '../theme';
import {
  navigationRef,
  syncActiveRouteFromRef,
  type MainTabParamList,
  type PlansStackParamList,
  type ProfileStackParamList,
  type RadarStackParamList,
  type RootStackParamList,
  type SearchStackParamList,
} from './navigationService';

export type { MainTabParamList, RootStackParamList };

const RootStack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();
const RadarStack = createNativeStackNavigator<RadarStackParamList>();
const SearchStack = createNativeStackNavigator<SearchStackParamList>();
const PlansStack = createNativeStackNavigator<PlansStackParamList>();
const ProfileStack = createNativeStackNavigator<ProfileStackParamList>();

const SHARED_STACK_OPTIONS = {
  headerShown: false,
  contentStyle: { backgroundColor: COLORS.background },
  freezeOnBlur: true,
} as const;

const NAV_THEME: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: COLORS.accent,
    background: COLORS.background,
    card: COLORS.surface,
    text: COLORS.textPrimary,
    border: COLORS.border,
    notification: COLORS.accent,
  },
};

const RadarStackNavigator: React.FC = () => (
  <RadarStack.Navigator
    initialRouteName="RadarHome"
    screenOptions={SHARED_STACK_OPTIONS}
  >
    <RadarStack.Screen name="RadarHome" component={RadarScreen} />
    <RadarStack.Screen name="EventDetail" component={EventDetailScreen} />
    <RadarStack.Screen name="ArtistDetail" component={ArtistDetailScreen} />
    <RadarStack.Screen name="VenueDetail" component={VenueDetailScreen} />
  </RadarStack.Navigator>
);

const SearchStackNavigator: React.FC = () => (
  <SearchStack.Navigator
    initialRouteName="SearchHome"
    screenOptions={SHARED_STACK_OPTIONS}
  >
    <SearchStack.Screen name="SearchHome" component={SearchScreen} />
    <SearchStack.Screen name="EventDetail" component={EventDetailScreen} />
    <SearchStack.Screen name="ArtistDetail" component={ArtistDetailScreen} />
    <SearchStack.Screen name="VenueDetail" component={VenueDetailScreen} />
  </SearchStack.Navigator>
);

const PlansStackNavigator: React.FC = () => (
  <PlansStack.Navigator
    initialRouteName="PlansHome"
    screenOptions={SHARED_STACK_OPTIONS}
  >
    <PlansStack.Screen name="PlansHome" component={PlansScreen} />
    <PlansStack.Screen name="EventDetail" component={EventDetailScreen} />
    <PlansStack.Screen name="ArtistDetail" component={ArtistDetailScreen} />
    <PlansStack.Screen name="VenueDetail" component={VenueDetailScreen} />
  </PlansStack.Navigator>
);

const ProfileStackNavigator: React.FC = () => (
  <ProfileStack.Navigator
    initialRouteName="ProfileHome"
    screenOptions={SHARED_STACK_OPTIONS}
  >
    <ProfileStack.Screen name="ProfileHome" component={ProfileScreen} />
    <ProfileStack.Screen
      name="ProfileArtists"
      component={ProfileArtistsScreen}
    />
    <ProfileStack.Screen name="EventDetail" component={EventDetailScreen} />
    <ProfileStack.Screen name="ArtistDetail" component={ArtistDetailScreen} />
    <ProfileStack.Screen name="VenueDetail" component={VenueDetailScreen} />
  </ProfileStack.Navigator>
);

const MainTabNavigator: React.FC = () => {
  const insets = useSafeAreaInsets();

  return (
    <Tab.Navigator
      initialRouteName="Radar"
      screenOptions={({ route }) => ({
        headerShown: false,
        freezeOnBlur: true,
        tabBarActiveTintColor: COLORS.accent,
        tabBarInactiveTintColor: COLORS.textMuted,
        tabBarStyle: {
          backgroundColor: COLORS.background,
          borderTopWidth: 1,
          borderTopColor: COLORS.border,
          height: LAYOUT.tabBarHeight + insets.bottom,
          paddingBottom: insets.bottom,
          paddingTop: 7,
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarItemStyle: {
          paddingBottom: 4,
        },
        tabBarLabelStyle: {
          fontFamily: FONT_FAMILIES.displaySemiBold,
          fontSize: 12.5,
          lineHeight: 15,
          letterSpacing: 0.9,
          marginTop: 2,
        },
        tabBarIcon: ({ focused, color }) => {
          let iconName: keyof typeof Ionicons.glyphMap;
          if (route.name === 'Radar') {
            iconName = focused ? 'radio' : 'radio-outline';
          } else if (route.name === 'Search') {
            iconName = focused ? 'search' : 'search-outline';
          } else if (route.name === 'Plans') {
            iconName = focused ? 'ticket' : 'ticket-outline';
          } else {
            iconName = focused ? 'person' : 'person-outline';
          }
          return <Ionicons name={iconName} size={22} color={color} />;
        },
      })}
    >
      <Tab.Screen
        name="Radar"
        component={RadarStackNavigator}
        options={{ tabBarLabel: 'RADAR' }}
      />
      <Tab.Screen
        name="Search"
        component={SearchStackNavigator}
        options={{ tabBarLabel: 'BUSCAR' }}
      />
      <Tab.Screen
        name="Plans"
        component={PlansStackNavigator}
        options={{ tabBarLabel: 'PLANES' }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileStackNavigator}
        options={{ tabBarLabel: 'PERFIL' }}
      />
    </Tab.Navigator>
  );
};

export const AppNavigator: React.FC = () => {
  return (
    <NavigationContainer
      ref={navigationRef}
      theme={NAV_THEME}
      onReady={syncActiveRouteFromRef}
      onStateChange={syncActiveRouteFromRef}
    >
      <RootStack.Navigator
        initialRouteName="MainTabs"
        screenOptions={SHARED_STACK_OPTIONS}
      >
        <RootStack.Screen name="MainTabs" component={MainTabNavigator} />
        <RootStack.Screen
          name="Calendar"
          component={CalendarScreen}
          options={{
            animation: 'fade',
            animationDuration: 160,
          }}
        />
      </RootStack.Navigator>
    </NavigationContainer>
  );
};
