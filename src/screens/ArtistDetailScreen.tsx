import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ArtistPreviewTrackList } from '../components/ArtistPreviewControls';
import { ArtistStatusBar } from '../components/ArtistStatusBar';
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { useAppState } from '../state/AppStateContext';
import { isEventPast } from '../state/search';
import { selectEventsForArtist } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import {
  buildSpotifySearchUrl,
  buildYouTubeLiveSearchUrl,
  openExternalUrl,
} from '../utils/deepLinks';
import { getTodayDateKey } from '../utils/format';

type DetailRoute = RouteProp<RootStackParamList, 'ArtistDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;

export const ArtistDetailScreen: React.FC = () => {
  const route = useRoute<DetailRoute>();
  const navigation = useNavigation<NavProp>();
  const { state, setArtistStatus, toggleArtistStatus, toggleEventIntent } =
    useAppState();

  const artist = state.artistsById[route.params.artistId];
  const todayKey = useMemo(() => getTodayDateKey(), []);
  const [showAllPast, setShowAllPast] = useState(false);

  const allArtistEvents = useMemo(
    () =>
      selectEventsForArtist(
        {
          artistsById: state.artistsById,
          venuesById: state.venuesById,
          eventsById: state.eventsById,
          homeLocation: state.homeLocation,
          scoringWeights: state.scoringWeights,
          dislikedStyles: state.onboardingProfile.dislikedStyles,
        },
        route.params.artistId
      ),
    [
      state.artistsById,
      state.venuesById,
      state.eventsById,
      state.homeLocation,
      state.scoringWeights,
      state.onboardingProfile.dislikedStyles,
      route.params.artistId,
    ]
  );

  const { upcomingEvents, pastEvents } = useMemo(() => {
    const upcoming: typeof allArtistEvents = [];
    const past: typeof allArtistEvents = [];
    for (const item of allArtistEvents) {
      if (isEventPast(item.event, todayKey)) {
        past.push(item);
      } else {
        upcoming.push(item);
      }
    }
    past.sort((a, b) => b.event.startsAt.localeCompare(a.event.startsAt));
    return { upcomingEvents: upcoming, pastEvents: past };
  }, [allArtistEvents, todayKey]);

  const handleOpenEvent = useCallback(
    (eventId: string, forDay?: string) => {
      navigation.navigate('EventDetail', { eventId, forDay });
    },
    [navigation]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      if (artistId !== route.params.artistId) {
        navigation.navigate('ArtistDetail', { artistId });
      }
    },
    [navigation, route.params.artistId]
  );

  const handleOpenVenue = useCallback(
    (venueId: string) => {
      navigation.navigate('VenueDetail', { venueId });
    },
    [navigation]
  );

  if (!artist) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>Artista no encontrado.</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      <View style={styles.heroCard}>
        <Text style={styles.name}>{artist.name}</Text>

        {artist.tags.length > 0 && (
          <View style={styles.tagsWrap}>
            {artist.tags.map((tag) => (
              <View key={tag} style={styles.tagPill}>
                <Text style={styles.tagText}>#{tag}</Text>
              </View>
            ))}
          </View>
        )}

        {artist.bio && <Text style={styles.bio}>{artist.bio}</Text>}

        <View style={styles.statusSection}>
          <Text style={styles.sectionLabel}>Nivel de interés</Text>
          <ArtistStatusBar
            status={artist.status}
            onChange={(nextStatus) => setArtistStatus(artist.id, nextStatus)}
          />
        </View>

        {/* Escucha rápida de previews (30s) */}
        <ArtistPreviewTrackList artistName={artist.name} />

        {/* Deep links a Spotify y YouTube Live */}
        <View style={styles.linksRow}>
          <Pressable
            onPress={() => openExternalUrl(buildSpotifySearchUrl(artist.name))}
            style={({ pressed }) => [
              styles.deepLinkBtn,
              styles.spotifyBtn,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="musical-notes" size={16} color="#0A1A10" />
            <Text style={styles.spotifyText}>Buscar en Spotify</Text>
          </Pressable>

          <Pressable
            onPress={() => openExternalUrl(buildYouTubeLiveSearchUrl(artist.name))}
            style={({ pressed }) => [
              styles.deepLinkBtn,
              styles.youtubeBtn,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="logo-youtube" size={16} color="#FFFFFF" />
            <Text style={styles.youtubeText}>Directos en YouTube</Text>
          </Pressable>
        </View>
      </View>

      <Text style={styles.eventsTitle}>
        Próximos conciertos ({upcomingEvents.length})
      </Text>

      {upcomingEvents.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            No hay fechas próximas activas para {artist.name}.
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
            onPressVenue={handleOpenVenue}
            onToggleArtistStatus={toggleArtistStatus}
            onToggleIntent={toggleEventIntent}
          />
        ))
      )}

      {pastEvents.length > 0 && (
        <View style={styles.pastSection}>
          <Text style={styles.eventsTitle}>
            Historial pasado ({pastEvents.length})
          </Text>
          {(showAllPast ? pastEvents : pastEvents.slice(0, 5)).map((item) => (
            <EventCard
              key={item.event.id}
              scored={item}
              homeCity={state.homeLocation.city}
              onPressEvent={handleOpenEvent}
              onPressArtist={handleOpenArtist}
              onPressVenue={handleOpenVenue}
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
                  : `Ver las ${pastEvents.length} fechas pasadas`}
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
    gap: SPACING.md,
    marginBottom: SPACING.lg,
  },
  name: {
    fontSize: 26,
    fontWeight: '800',
    color: COLORS.text,
  },
  tagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagPill: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  tagText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  bio: {
    fontSize: 14,
    color: COLORS.textMuted,
    lineHeight: 20,
  },
  statusSection: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  linksRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  deepLinkBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
  },
  spotifyBtn: {
    backgroundColor: COLORS.spotify,
  },
  spotifyText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0A1A10',
  },
  youtubeBtn: {
    backgroundColor: COLORS.youtube,
  },
  youtubeText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  eventsTitle: {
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
    opacity: 0.8,
  },
});
