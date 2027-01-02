import { Ionicons } from '@expo/vector-icons';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  DetailFloatingTopBar,
  DetailImmersiveHeader,
} from '../components/DetailImmersiveHeader';
import { EventCard } from '../components/EventCard';
import { useSignalFaderDragging } from '../components/SignalFaderOverlay';
import {
  FloatingScoreChip,
  PopScale,
} from '../components/GamificationEffects';
import { UnderlineTabs, type UnderlineTabItem } from '../components/UnderlineTabs';
import type { RootStackParamList } from '../navigation/navigationService';
import { haversineDistanceKm } from '../scoring';
import {
  useAppActions,
  useIsFavoriteVenue,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import { isEventPast } from '../state/search';
import { selectEventsForVenue } from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
  TYPOGRAPHY,
} from '../theme';
import type { ScoredEvent } from '../types';
import { openExternalUrl, openVenueInMaps } from '../utils/deepLinks';
import { formatDistanceKm } from '../utils/format';
import { useTodayDateKey } from '../utils/useTodayDateKey';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
type VenueRoute = RouteProp<RootStackParamList, 'VenueDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;
type EventsTab = 'upcoming' | 'past';

function formatCoordinates(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir} · ${Math.abs(lng).toFixed(
    4
  )}° ${lngDir}`;
}

export const VenueDetailScreen: React.FC = () => {
  const route = useRoute<VenueRoute>();
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const { toggleArtistStatus, toggleEventIntent, toggleFavoriteVenue } =
    useAppActions();
  const audioPlayerActive = useIsAudioPreviewActive();
  const isFaderDragging = useSignalFaderDragging();
  const selectorInput = useScoringSelectorInput();
  const isFavoriteVenue = useIsFavoriteVenue(route.params.venueId);
  const [favoriteBurstKey, setFavoriteBurstKey] = useState(0);
  const scrollY = useRef(new Animated.Value(0)).current;
  const handleScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: scrollY } } }],
        { useNativeDriver: USE_NATIVE_DRIVER }
      ),
    [scrollY]
  );

  const venue = selectorInput.venuesById[route.params.venueId];
  const todayKey = useTodayDateKey();

  const allVenueEvents = useMemo(
    () => selectEventsForVenue(selectorInput, route.params.venueId),
    [selectorInput, route.params.venueId]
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
    scrollY.setValue(0);
  }, [route.params.venueId, scrollY]);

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

  const keyExtractor = useCallback((item: ScoredEvent) => item.event.id, []);

  // `hideVenue={true}` omits the redundant venue name from every gig card in this screen
  const renderEventItem = useCallback(
    ({ item }: { item: ScoredEvent }) => (
      <View style={styles.eventItemWrap}>
        <EventCard
          scored={item}
          homeCity={selectorInput.homeLocation.city}
          hideVenue
          onPressEvent={handleOpenEvent}
          onPressArtist={handleOpenArtist}
          onToggleArtistStatus={toggleArtistStatus}
          onToggleIntent={toggleEventIntent}
        />
      </View>
    ),
    [
      selectorInput.homeLocation.city,
      handleOpenEvent,
      handleOpenArtist,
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

  const handleToggleFavorite = useCallback(() => {
    if (!venue) return;
    if (!isFavoriteVenue) {
      setFavoriteBurstKey((k) => k + 1);
    }
    toggleFavoriteVenue(venue.id);
  }, [venue, isFavoriteVenue, toggleFavoriteVenue]);

  const eventTabs = useMemo<UnderlineTabItem<EventsTab>[]>(
    () => [
      { key: 'upcoming', label: 'PRÓXIMOS', count: upcomingEvents.length },
      { key: 'past', label: 'PASADOS', count: pastEvents.length },
    ],
    [upcomingEvents.length, pastEvents.length]
  );

  if (!venue) {
    return (
      <View style={styles.container}>
        <DetailImmersiveHeader
          variant="blueprint"
          onBack={() => navigation.goBack()}
        />
        <View style={styles.missing}>
          <Text style={styles.missingText}>Sala no encontrada.</Text>
        </View>
      </View>
    );
  }

  const distanceKm = haversineDistanceKm(selectorInput.homeLocation, venue);
  const displayedEvents =
    activeTab === 'upcoming' ? upcomingEvents : pastEvents;
  const coordsText = formatCoordinates(venue.lat, venue.lng);

  const listHeader = (
    <View>
      {/* Hero Blueprint técnico unificado 252px (#0A0A0E + micro-rejilla #17171F) */}
      <DetailImmersiveHeader
        variant="blueprint"
        hideTopControls
        blueprintContent={
          <View style={styles.blueprintSpecs}>
            <View style={styles.blueprintTopRow}>
              <View style={styles.blueprintSpecGroup}>
                <Text style={styles.blueprintMicroLabel}>UBICACIÓN</Text>
                <Text style={styles.blueprintCoordText} numberOfLines={1}>
                  {coordsText} · {formatDistanceKm(distanceKm)}
                </Text>
              </View>

              {typeof venue.capacity === 'number' && venue.capacity > 0 && (
                <View style={styles.blueprintCapacityBox}>
                  <Text style={styles.blueprintMicroLabel}>AFORO</Text>
                  <Text style={styles.blueprintCapacityValue} numberOfLines={1}>
                    {venue.capacity.toLocaleString('es-ES')}
                  </Text>
                </View>
              )}
            </View>

            {topVenueTags.length > 0 && (
              <Text style={styles.blueprintGenresText} numberOfLines={1}>
                {topVenueTags.join(' · ').toUpperCase()}
              </Text>
            )}
          </View>
        }
      />

      {/* Bloque superior (Nombre + ubicación + MAPA/WEB OFICIAL + UnderlineTabs) */}
      <View style={styles.fixedHeader}>
        <View style={styles.venueInfoSection}>
          <Text style={styles.entityKicker}>SALA</Text>

          <Text style={styles.venueTitle} numberOfLines={2}>
            {venue.name}
          </Text>

          <View style={styles.locationRow}>
            <Ionicons
              name="location-outline"
              size={13}
              color={COLORS.textMuted}
            />
            <Text style={styles.locationText} numberOfLines={1}>
              {venue.neighborhood ? `${venue.neighborhood}, ` : ''}
              {venue.city}
              {venue.country && venue.country !== 'España'
                ? `, ${venue.country}`
                : ''}
            </Text>
          </View>

          <View style={styles.actionsRow}>
            <Pressable
              onPress={() => void openVenueInMaps(venue)}
              style={({ pressed }) => [
                styles.actionBtn,
                styles.actionBtnFilled,
                pressed && styles.pressed,
              ]}
              accessibilityRole="link"
              accessibilityLabel={`Abrir ubicación de ${venue.name} en Maps`}
            >
              <Ionicons
                name="map-outline"
                size={14}
                color={COLORS.onAccent}
              />
              <Text style={styles.actionBtnTextFilled}>MAPA</Text>
            </Pressable>

            {venue.sourceUrl && (
              <Pressable
                onPress={() => void openExternalUrl(venue.sourceUrl!)}
                style={({ pressed }) => [
                  styles.actionBtn,
                  styles.actionBtnOutline,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Web oficial de ${venue.name}`}
              >
                <Ionicons
                  name="open-outline"
                  size={14}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.actionBtnTextOutline}>WEB OFICIAL</Text>
              </Pressable>
            )}
          </View>
        </View>

        <UnderlineTabs
          tabs={eventTabs}
          activeKey={activeTab}
          onChange={setActiveTab}
        />
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <DetailFloatingTopBar
        onBack={() => navigation.goBack()}
        scrollY={scrollY}
        scrolledTitle={venue.name}
        rightSlot={
          <Pressable
            onPress={handleToggleFavorite}
            hitSlop={8}
            style={({ pressed }) => [
              styles.favoriteBtn,
              isFavoriteVenue && styles.favoriteBtnActive,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: isFavoriteVenue }}
            accessibilityLabel={
              isFavoriteVenue
                ? `Quitar ${venue.name} de salas favoritas`
                : `Marcar ${venue.name} como sala favorita`
            }
          >
            <PopScale active={isFavoriteVenue} triggerKey={favoriteBurstKey}>
              <Ionicons
                name={isFavoriteVenue ? 'heart' : 'heart-outline'}
                size={14}
                color={isFavoriteVenue ? COLORS.onAccent : COLORS.textPrimary}
              />
            </PopScale>
            <FloatingScoreChip
              triggerKey={favoriteBurstKey}
              icon={{ name: 'heart', size: 17 }}
              color={COLORS.accent}
              tiltDeg={5}
              style={styles.favoriteChipAnchor}
            />
            <Text
              style={[
                styles.favoriteBtnText,
                isFavoriteVenue && styles.favoriteBtnTextActive,
              ]}
              numberOfLines={1}
            >
              FAVORITA
            </Text>
          </Pressable>
        }
      />

      {/* Vista scrollable completa: Hero Blueprint 252px + info + tabs + conciertos */}
      <Animated.FlatList
        style={styles.eventsList}
        contentContainerStyle={[
          styles.eventsListContent,
          {
            paddingBottom:
              SPACING.xl +
              (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0),
          },
        ]}
        ListHeaderComponent={listHeader}
        data={displayedEvents}
        keyExtractor={keyExtractor}
        renderItem={renderEventItem}
        scrollEnabled={!isFaderDragging}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        ListEmptyComponent={
          <View style={styles.eventItemWrap}>
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>
                {activeTab === 'upcoming'
                  ? `No hay conciertos próximos activos en ${venue.name}.`
                  : `No hay eventos pasados registrados en ${venue.name}.`}
              </Text>
            </View>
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
    backgroundColor: COLORS.background,
  },
  missing: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.background,
  },
  missingText: {
    color: COLORS.textMuted,
    fontSize: 14,
  },
  favoriteBtn: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(6, 6, 8, 0.78)',
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  favoriteBtnActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  favoriteBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
  },
  favoriteBtnTextActive: {
    color: COLORS.onAccent,
  },
  favoriteChipAnchor: {
    top: 32,
    right: 10,
  },
  blueprintSpecs: {
    gap: 6,
  },
  blueprintTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  blueprintSpecGroup: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  blueprintMicroLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 1.4,
    color: COLORS.textMuted,
  },
  blueprintCoordText: {
    fontSize: 12,
    lineHeight: 16,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  blueprintCapacityBox: {
    alignItems: 'flex-end',
    gap: 1,
    flexShrink: 0,
  },
  blueprintCapacityValue: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16,
    lineHeight: 18,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  blueprintGenresText: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 11.5,
    lineHeight: 14,
    letterSpacing: 1.0,
    color: COLORS.textMuted,
  },
  fixedHeader: {
    backgroundColor: COLORS.background,
    marginBottom: 14,
  },
  venueInfoSection: {
    paddingHorizontal: SPACING.md,
    paddingTop: 6,
    paddingBottom: SPACING.md,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  entityKicker: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12.5,
    lineHeight: 15,
    letterSpacing: 1.3,
    color: COLORS.textMuted,
  },
  venueTitle: {
    ...TYPOGRAPHY.heroTitle,
    fontSize: 29,
    lineHeight: 32,
    color: COLORS.textPrimary,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  locationText: {
    flex: 1,
    fontSize: 14.5,
    color: COLORS.textSecondary,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: 3,
  },
  actionBtn: {
    flex: 1,
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  actionBtnFilled: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  actionBtnOutline: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.borderStrong,
  },
  actionBtnTextFilled: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14.5,
    lineHeight: 18,
    letterSpacing: 1.0,
    color: COLORS.onAccent,
  },
  actionBtnTextOutline: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14.5,
    lineHeight: 18,
    letterSpacing: 1.0,
    color: COLORS.textPrimary,
  },
  eventsList: {
    flex: 1,
  },
  eventsListContent: {},
  eventItemWrap: {
    paddingHorizontal: 16,
  },
  emptyBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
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
    opacity: 0.72,
  },
});
