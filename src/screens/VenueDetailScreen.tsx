import { Ionicons } from '@expo/vector-icons';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { haversineDistanceKm } from '../scoring';
import { useAppState } from '../state/AppStateContext';
import { isEventPast } from '../state/search';
import { selectEventsForVenue } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ScoredEvent } from '../types';
import { openExternalUrl, openVenueInMaps } from '../utils/deepLinks';
import { formatDistanceKm, getTodayDateKey } from '../utils/format';

type VenueRoute = RouteProp<RootStackParamList, 'VenueDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;
type EventsTab = 'upcoming' | 'past';

export const VenueDetailScreen: React.FC = () => {
  const route = useRoute<VenueRoute>();
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const { state, toggleArtistStatus, toggleEventIntent } = useAppState();

  const venue = state.venuesById[route.params.venueId];
  const todayKey = useMemo(() => getTodayDateKey(), []);

  useLayoutEffect(() => {
    if (venue?.name) {
      navigation.setOptions({ title: venue.name });
    }
  }, [navigation, venue?.name]);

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
    const upcoming: ScoredEvent[] = [];
    const past: ScoredEvent[] = [];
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

  const [activeTab, setActiveTab] = useState<EventsTab>(() =>
    upcomingEvents.length === 0 && pastEvents.length > 0 ? 'past' : 'upcoming'
  );

  useEffect(() => {
    setActiveTab(
      upcomingEvents.length === 0 && pastEvents.length > 0 ? 'past' : 'upcoming'
    );
  }, [route.params.venueId]);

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

  const keyExtractor = useCallback((item: ScoredEvent) => item.event.id, []);

  const renderEventItem = useCallback(
    ({ item }: { item: ScoredEvent }) => (
      <EventCard
        scored={item}
        homeCity={state.homeLocation.city}
        onPressEvent={handleOpenEvent}
        onPressArtist={handleOpenArtist}
        onPressVenue={noopPressVenue}
        onToggleArtistStatus={toggleArtistStatus}
        onToggleIntent={toggleEventIntent}
      />
    ),
    [
      state.homeLocation.city,
      handleOpenEvent,
      handleOpenArtist,
      noopPressVenue,
      toggleArtistStatus,
      toggleEventIntent,
    ]
  );

  const topVenueTags = useMemo(() => {
    const sourceEvents =
      upcomingEvents.length > 0 ? upcomingEvents : allVenueEvents;
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of sourceEvents) {
      const seenInEvent = new Set<string>();
      const rawTags: string[] = [
        ...(item.event.inferredTags ?? []),
        ...item.lineupArtists.slice(0, 3).flatMap((a) => a.tags),
      ];
      for (const raw of rawTags) {
        const trimmed = raw.trim();
        const key = trimmed.toLowerCase();
        if (!key || seenInEvent.has(key)) continue;
        seenInEvent.add(key);
        const prev = counts.get(key);
        if (prev) prev.count += 1;
        else counts.set(key, { label: trimmed, count: 1 });
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 4)
      .map((t) => t.label);
  }, [upcomingEvents, allVenueEvents]);

  if (!venue) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>Sala no encontrada.</Text>
      </View>
    );
  }

  const distanceKm = haversineDistanceKm(state.homeLocation, venue);
  const hasPastEvents = pastEvents.length > 0;
  const effectiveTab: EventsTab = hasPastEvents ? activeTab : 'upcoming';
  const displayedEvents =
    effectiveTab === 'upcoming' ? upcomingEvents : pastEvents;

  return (
    <View style={styles.container}>
      {/* Cabecera fija compacta (el nombre de la sala ya está en el header nativo) */}
      <View style={styles.fixedHeader}>
        <View style={styles.infoCard}>
          <View style={styles.infoLeft}>
            <View style={styles.locationRow}>
              <Ionicons
                name="location-outline"
                size={14}
                color={COLORS.textMuted}
              />
              <Text style={styles.location} numberOfLines={1}>
                {venue.neighborhood ? `${venue.neighborhood}, ` : ''}
                {venue.city}
                {venue.country && venue.country !== 'España'
                  ? `, ${venue.country}`
                  : ''}
                {' · '}
                {formatDistanceKm(distanceKm)}
              </Text>
            </View>
            {venue.capacity && (
              <Text style={styles.metaSubLine}>
                Aforo aproximado: {venue.capacity.toLocaleString('es-ES')}{' '}
                personas
              </Text>
            )}
            {topVenueTags.length > 0 && (
              <Text style={styles.metaSubLine} numberOfLines={1}>
                Suele programar: {topVenueTags.join(' · ')}
              </Text>
            )}
          </View>

          <View style={styles.venueActions}>
            <Pressable
              onPress={() => void openVenueInMaps(venue)}
              style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
              accessibilityRole="link"
              accessibilityLabel={`Abrir ubicación de ${venue.name} en Maps`}
            >
              <Ionicons name="map-outline" size={14} color="#D8CEFF" />
              <Text style={styles.actionBtnText}>Mapa</Text>
            </Pressable>

            {venue.sourceUrl && (
              <Pressable
                onPress={() => void openExternalUrl(venue.sourceUrl!)}
                style={({ pressed }) => [
                  styles.actionBtn,
                  styles.webBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Web oficial de ${venue.name}`}
              >
                <Ionicons
                  name="open-outline"
                  size={14}
                  color={COLORS.textMuted}
                />
                <Text style={styles.webBtnText}>Web</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Selector de 2 pestañas solo si hay pasados; si no, encabezado fino */}
        {hasPastEvents ? (
          <View style={styles.tabsRow}>
            <Pressable
              onPress={() => setActiveTab('upcoming')}
              style={[
                styles.tabBtn,
                effectiveTab === 'upcoming' && styles.tabBtnActive,
              ]}
              accessibilityRole="tab"
              accessibilityState={{ selected: effectiveTab === 'upcoming' }}
            >
              <Text
                style={[
                  styles.tabText,
                  effectiveTab === 'upcoming' && styles.tabTextActive,
                ]}
                numberOfLines={1}
              >
                Próximos ({upcomingEvents.length})
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setActiveTab('past')}
              style={[
                styles.tabBtn,
                effectiveTab === 'past' && styles.tabBtnActive,
              ]}
              accessibilityRole="tab"
              accessibilityState={{ selected: effectiveTab === 'past' }}
            >
              <Text
                style={[
                  styles.tabText,
                  effectiveTab === 'past' && styles.tabTextActive,
                ]}
                numberOfLines={1}
              >
                Pasados ({pastEvents.length})
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.singleTabHeader}>
            <Text style={styles.singleTabHeaderText}>
              Próxima programación ({upcomingEvents.length})
            </Text>
          </View>
        )}
      </View>

      {/* Lista inferior fija con scroll independiente */}
      <FlatList
        style={styles.eventsList}
        contentContainerStyle={[
          styles.eventsListContent,
          { paddingBottom: Math.max(insets.bottom, SPACING.lg) },
        ]}
        data={displayedEvents}
        keyExtractor={keyExtractor}
        renderItem={renderEventItem}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              {effectiveTab === 'upcoming'
                ? `No hay conciertos próximos activos en ${venue.name}.`
                : `No hay eventos pasados registrados en ${venue.name}.`}
            </Text>
          </View>
        }
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        removeClippedSubviews
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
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
  fixedHeader: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
    gap: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  infoLeft: {
    flex: 1,
    gap: 3,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  location: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.text,
  },
  metaSubLine: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
    paddingLeft: 19,
  },
  venueActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  webBtn: {
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  webBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  tabsRow: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 3,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
  },
  tabBtnActive: {
    backgroundColor: COLORS.accent,
  },
  tabText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  tabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  singleTabHeader: {
    paddingHorizontal: 2,
    paddingTop: 2,
  },
  singleTabHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  eventsList: {
    flex: 1,
  },
  eventsListContent: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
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
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
});
