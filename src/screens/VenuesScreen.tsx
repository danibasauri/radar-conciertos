import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '../navigation/AppNavigator';
import {
  TOP_TAB_BAR_HEIGHT,
  useTabBarVisibility,
} from '../navigation/TabBarVisibilityContext';
import { useAppState } from '../state/AppStateContext';
import { selectLocalVenues } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import { formatDistanceKm } from '../utils/format';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

export const VenuesScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const { state, toggleFollowVenue } = useAppState();
  const { onScrollForTabBar, showTabBar } = useTabBarVisibility();

  useFocusEffect(
    useCallback(() => {
      showTabBar();
    }, [showTabBar])
  );

  const venues = useMemo(() => selectLocalVenues(state), [state]);
  const followedCount = useMemo(
    () => venues.filter((item) => item.venue.followed).length,
    [venues]
  );

  return (
    <View style={styles.safeArea}>
      <FlatList
        data={venues}
        keyExtractor={(item) => item.venue.id}
        contentContainerStyle={[
          styles.listContent,
          {
            paddingTop: insets.top + TOP_TAB_BAR_HEIGHT + SPACING.md,
            paddingBottom: Math.max(insets.bottom, SPACING.xl),
          },
        ]}
        onScroll={onScrollForTabBar}
        scrollEventThrottle={16}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.title}>Salas locales</Text>
            <Text style={styles.subtitle}>
              {followedCount} seguidas de {venues.length} · Seguir suma +
              {state.scoringWeights.followedVenueBonus} pts en Radar
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const { venue, distanceKm, upcomingCount } = item;
          return (
            <Pressable
              onPress={() =>
                navigation.navigate('VenueDetail', { venueId: venue.id })
              }
              style={({ pressed }) => [styles.rowCard, pressed && styles.pressed]}
            >
              <View style={styles.info}>
                <View style={styles.nameRow}>
                  <Text style={styles.venueName} numberOfLines={1}>
                    {venue.name}
                  </Text>
                </View>
                <Text style={styles.meta}>
                  {venue.neighborhood ? `${venue.neighborhood}, ` : ''}
                  {venue.city} · {formatDistanceKm(distanceKm)}
                </Text>
                <Text style={styles.countText}>
                  {upcomingCount === 0
                    ? 'Sin fechas próximas en catálogo'
                    : upcomingCount === 1
                    ? '1 concierto próximo'
                    : `${upcomingCount} conciertos próximos`}
                </Text>
              </View>

              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  toggleFollowVenue(venue.id);
                }}
                style={({ pressed }) => [
                  styles.followBtn,
                  venue.followed && styles.followBtnActive,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name={venue.followed ? 'star' : 'star-outline'}
                  size={14}
                  color={venue.followed ? COLORS.wouldGo : COLORS.textMuted}
                />
                <Text
                  style={[
                    styles.followText,
                    venue.followed && styles.followTextActive,
                  ]}
                >
                  {venue.followed ? 'Siguiendo' : 'Seguir'}
                </Text>
              </Pressable>
            </Pressable>
          );
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  header: {
    paddingBottom: SPACING.md,
    marginBottom: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 3,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: COLORS.text,
  },
  subtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
  },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    marginBottom: SPACING.sm,
    gap: SPACING.md,
  },
  info: {
    flex: 1,
    gap: 3,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  venueName: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
  },
  meta: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  countText: {
    fontSize: 12,
    color: COLORS.accent,
    fontWeight: '600',
    marginTop: 2,
  },
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
  },
  followBtnActive: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: COLORS.wouldGo,
  },
  followText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  followTextActive: {
    color: COLORS.wouldGo,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.78,
  },
});
