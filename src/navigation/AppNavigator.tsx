import { Ionicons } from '@expo/vector-icons';
import {
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import {
  DarkTheme,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArtistDetailScreen } from '../screens/ArtistDetailScreen';
import { EventDetailScreen } from '../screens/EventDetailScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { RadarScreen } from '../screens/RadarScreen';
import { SearchScreen } from '../screens/SearchScreen';
import { VenueDetailScreen } from '../screens/VenueDetailScreen';
import { useAppState } from '../state/AppStateContext';
import { COLORS, SPACING } from '../theme';
import {
  TOP_TAB_BAR_HEIGHT,
  TabBarVisibilityProvider,
  useTabBarVisibility,
} from './TabBarVisibilityContext';

export type MainTabsParamList = {
  Radar: undefined;
  Search: undefined;
  Profile: undefined;
};

export type RootStackParamList = {
  MainTabs: undefined;
  EventDetail: { eventId: string; forDay?: string };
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

const TAB_ICONS: Record<
  keyof MainTabsParamList,
  [keyof typeof Ionicons.glyphMap, keyof typeof Ionicons.glyphMap]
> = {
  Radar: ['radio', 'radio-outline'],
  Search: ['search', 'search-outline'],
  Profile: ['person', 'person-outline'],
};

const AnimatedTopTabBar: React.FC<BottomTabBarProps> = ({
  state,
  descriptors,
  navigation,
}) => {
  const insets = useSafeAreaInsets();
  const { hideProgress, showTabBar } = useTabBarVisibility();

  const translateY = hideProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -(TOP_TAB_BAR_HEIGHT + 8)],
  });

  const opacity = hideProgress.interpolate({
    inputRange: [0, 0.7, 1],
    outputRange: [1, 0.25, 0],
  });

  return (
    <>
      {/* Solid status-bar shield so the sliding top tab bar tucks cleanly underneath */}
      <View
        pointerEvents="none"
        style={[styles.statusBarShield, { height: insets.top }]}
      />

      <Animated.View
        style={[
          styles.topTabBar,
          {
            top: insets.top,
            height: TOP_TAB_BAR_HEIGHT,
            opacity,
            transform: [{ translateY }],
          },
        ]}
      >
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const label =
            typeof options.title === 'string' ? options.title : route.name;
          const isFocused = state.index === index;
          const routeName = route.name as keyof MainTabsParamList;
          const [activeIcon, inactiveIcon] = TAB_ICONS[routeName];

          const onPress = () => {
            showTabBar();
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!isFocused && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          };

          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="tab"
              accessibilityState={{ selected: isFocused }}
              accessibilityLabel={label}
              style={({ pressed }) => [
                styles.topTabItem,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name={isFocused ? activeIcon : inactiveIcon}
                size={16}
                color={isFocused ? COLORS.accent : COLORS.textSubtle}
              />
              <Text
                style={[
                  styles.topTabLabel,
                  isFocused && styles.topTabLabelActive,
                ]}
                numberOfLines={1}
              >
                {label}
              </Text>
              {isFocused && <View style={styles.activeIndicator} />}
            </Pressable>
          );
        })}
      </Animated.View>
    </>
  );
};

function MainTabsNavigator() {
  return (
    <TabBarVisibilityProvider>
      <Tab.Navigator
        tabBar={(props) => <AnimatedTopTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          freezeOnBlur: true,
        }}
      >
        <Tab.Screen
          name="Radar"
          component={RadarScreen}
          options={{ title: 'Radar' }}
        />
        <Tab.Screen
          name="Search"
          component={SearchScreen}
          options={{ title: 'Buscar' }}
        />
        <Tab.Screen
          name="Profile"
          component={ProfileScreen}
          options={{ title: 'Mi Perfil' }}
        />
      </Tab.Navigator>
    </TabBarVisibilityProvider>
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
          headerTitleStyle: { fontWeight: '700', fontSize: 16.5 },
          contentStyle: { backgroundColor: COLORS.bg },
          freezeOnBlur: true,
        }}
      >
        <Stack.Screen
          name="MainTabs"
          component={MainTabsNavigator}
          options={{ headerShown: false }}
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

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusBarShield: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: COLORS.bg,
    zIndex: 30,
  },
  topTabBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    paddingHorizontal: SPACING.xs,
    zIndex: 20,
  },
  topTabItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    position: 'relative',
  },
  topTabLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  topTabLabelActive: {
    color: COLORS.text,
    fontWeight: '800',
  },
  activeIndicator: {
    position: 'absolute',
    bottom: 0,
    left: '18%',
    right: '18%',
    height: 2.5,
    borderRadius: 2,
    backgroundColor: COLORS.accent,
  },
  pressed: {
    opacity: 0.72,
  },
});
