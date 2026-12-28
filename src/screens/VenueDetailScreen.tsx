import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { haversineDistanceKm } from '../scoring';
import { useAppState } from '../state/AppStateContext';
import { isEventPast } from '../state/search';
import { selectEventsForVenue } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import { openExternalUrl } from '../utils/deepLinks';
import { formatDistanceKm, getTodayDateKey } from '../utils/format';

type VenueRoute = RouteProp<RootStackParamList, 'VenueDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;

export const VenueDetailScreen: React.FC = () => {
  const route = useRoute<VenueRoute>();
  const navigation = useNavigation<NavProp>();
  const { state, toggleFollowVenue, toggleArtistStatus, toggleEventIntent } =
    useAppState();

  const venue = state.venuesById[route.params.venueId];
  const todayKey = useMemo(() => getTodayDateKey(), []);
  const [showAllPast, setShowAllPast] = useState(false);

  const allVenueEvents = useMemo(
    () =>
      selectEventsForVenue(
        {
          artistsById: state.artistsById,
          venuesById: state.venuesById,
          eventsById: state.eventsById,
          homeLocation: state.homeLocation,
          scoringWeights: state.scoringWeights,
          dislikedStyles: state.onboardingProfile.dislikedStyles,
        },
        route.params.venueId
      ),
    [
      state.artistsById,
      state.venuesById,
      state.eventsById,
      state.homeLocation,
      state.scoringWeights,
      state.onboardingProfile.dislikedStyles,
      route.params.venueId,
    ]
  );

  const { upcomingEvents, pastEvents } = useMemo(() => {
    const upcoming: typeof allVenueEvents = [];
    const past: typeof allVenueEvents = [];
    for (const item of allVenueEvents) {
      if (isEventPast(item.event, todayKey)) {
        past.push(item);
      } else {
        upcoming.push(item);
      }
    }
    past.sort((a, b) => b.event.startsAt.localeCompare(a.event.startsAt));
    return { upcomingEvents: upcoming, pastEvents: past };
  }, [allVenueEvents, todayKey]);

  const handleOpenEvent = useCallback(
    (eventId: string, forDay?: string) => {
      navigation.navigate('EventDetail', { eventId, forDay });
    },
    [navigation]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      navigation.navigate('ArtistDetail', { artistId });
    },
    [navigation]
  );

  const noopPressVenue = useCallback(() => {}, []);

  if (!venue) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>Sala no encontrada.</Text>
      </View>
    );
  }

  const distanceKm = haversineDistanceKm(state.homeLocation, venue);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      <View style={styles.heroCard}>
        <Text style={styles.name}>{venue.name}</Text>
        <Text style={styles.location}>
          {venue.neighborhood ? `${venue.neighborhood}, ` : ''}
          {venue.city}, {venue.country} · {formatDistanceKm(distanceKm)}
        </Text>
        {venue.capacity && (
          <Text style={styles.capacity}>
            Aforo aproximado: {venue.capacity.toLocaleString('es-ES')} personas
          </Text>
        )}

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => toggleFollowVenue(venue.id)}
            style={({ pressed }) => [
              styles.followBtn,
              venue.followed && styles.followBtnActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name={venue.followed ? 'star' : 'star-outline'}
              size={16}
              color={venue.followed ? COLORS.wouldGo : COLORS.text}
            />
            <Text
              style={[
                styles.followBtnText,
                venue.followed && { color: COLORS.wouldGo },
              ]}
            >
              {venue.followed ? 'Siguiendo sala' : 'Seguir sala'}
            </Text>
          </Pressable>

          {venue.sourceUrl && (
            <Pressable
              onPress={() => openExternalUrl(venue.sourceUrl!)}
              style={({ pressed }) => [styles.webBtn, pressed && styles.pressed]}
            >
              <Ionicons name="open-outline" size={16} color={COLORS.accent} />
              <Text style={styles.webBtnText}>Web</Text>
            </Pressable>
          )}
        </View>
      </View>

      <Text style={styles.sectionTitle}>
        Próxima programación ({upcomingEvents.length})
      </Text>

      {upcomingEvents.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            No hay conciertos próximos activos en {venue.name}.
          </Text>
        </View>
      ) : (
        upcomingEvents.map((item) => (
          <EventCard
            key={item.event.id}
            scored={item}
            homeCity={state.homeLocation.city}
            onPressEvent={handleOpenEvent}
            onPressArtist={handleOpenArtist}
            onPressVenue={noopPressVenue}
            onToggleArtistStatus={toggleArtistStatus}
            onToggleIntent={toggleEventIntent}
          />
        ))
      )}

      {pastEvents.length > 0 && (
        <View style={styles.pastSection}>
          <Text style={styles.sectionTitle}>
            Ediciones / eventos pasados ({pastEvents.length})
          </Text>
          {(showAllPast ? pastEvents : pastEvents.slice(0, 5)).map((item) => (
            <EventCard
              key={item.event.id}
              scored={item}
              homeCity={state.homeLocation.city}
              onPressEvent={handleOpenEvent}
              onPressArtist={handleOpenArtist}
              onPressVenue={noopPressVenue}
              onToggleArtistStatus={toggleArtistStatus}
              onToggleIntent={toggleEventIntent}
            />
          ))}
          {pastEvents.length > 5 && (
            <Pressable
              onPress={() => setShowAllPast((prev) => !prev)}
              style={({ pressed }) => [
                styles.showMorePastBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.showMorePastText}>
                {showAllPast
                  ? 'Mostrar menos'
                  : `Ver los ${pastEvents.length} eventos pasados`}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xl,
  },
  missing: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bg,
  },
  missingText: {
    color: COLORS.textMuted,
    fontSize: 15,
  },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: SPACING.sm,
    marginBottom: SPACING.lg,
  },
  name: {
    fontSize: 25,
    fontWeight: '800',
    color: COLORS.text,
  },
  location: {
    fontSize: 14,
    color: COLORS.textMuted,
  },
  capacity: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  followBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
  },
  followBtnActive: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: COLORS.wouldGo,
  },
  followBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  webBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  webBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: SPACING.md,
  },
  emptyBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  pastSection: {
    marginTop: SPACING.lg,
  },
  showMorePastBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    marginTop: SPACING.xs,
  },
  showMorePastText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.accent,
  },
  pressed: {
    opacity: 0.78,
  },
});
