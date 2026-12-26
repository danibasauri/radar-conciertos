import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { useAppState } from '../state/AppStateContext';
import { selectEuropeTourFeed } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

export const MyArtistsScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const { state, toggleEventIntent, openTuner } = useAppState();
  const [onlyLove, setOnlyLove] = useState(false);
  const [sortBy, setSortBy] = useState<'relevance' | 'date'>('relevance');

  const tourEvents = useMemo(
    () => selectEuropeTourFeed(state, { onlyLove, sortBy }),
    [state, onlyLove, sortBy]
  );

  const savedArtists = useMemo(() => {
    return Object.values(state.artistsById)
      .filter((artist) =>
        onlyLove
          ? artist.status === 'love'
          : artist.status === 'love' || artist.status === 'like'
      )
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'love' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [state.artistsById, onlyLove]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>Mis Artistas · Europa</Text>
        <Text style={styles.subtitle}>
          {savedArtists.length} artistas seguidos · {tourEvents.length} fechas en gira
        </Text>

        <View style={styles.controlsRow}>
          <Pressable
            onPress={() => setOnlyLove((prev) => !prev)}
            style={({ pressed }) => [
              styles.filterChip,
              onlyLove && styles.filterChipLoveActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name={onlyLove ? 'heart' : 'heart-outline'}
              size={14}
              color={onlyLove ? COLORS.love : COLORS.textMuted}
            />
            <Text
              style={[
                styles.filterText,
                onlyLove && { color: COLORS.love, fontWeight: '700' },
              ]}
            >
              Solo imprescindibles (love)
            </Text>
          </Pressable>

          <Pressable
            onPress={() =>
              setSortBy((prev) => (prev === 'relevance' ? 'date' : 'relevance'))
            }
            style={({ pressed }) => [styles.sortChip, pressed && styles.pressed]}
          >
            <Ionicons name="swap-vertical" size={14} color={COLORS.textMuted} />
            <Text style={styles.filterText}>
              {sortBy === 'relevance' ? 'Afinidad' : 'Fecha'}
            </Text>
          </Pressable>
        </View>
      </View>

      <FlatList
        data={tourEvents}
        keyExtractor={(item) => item.event.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          savedArtists.length > 0 ? (
            <View style={styles.savedSection}>
              <Text style={styles.savedTitle}>
                Tu perfil ({savedArtists.length})
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.savedChipsRow}
              >
                {savedArtists.map((artist) => {
                  const isLove = artist.status === 'love';
                  return (
                    <Pressable
                      key={artist.id}
                      onPress={() =>
                        navigation.navigate('ArtistDetail', {
                          artistId: artist.id,
                        })
                      }
                      style={({ pressed }) => [
                        styles.artistChip,
                        isLove ? styles.artistChipLove : styles.artistChipLike,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Ionicons
                        name={isLove ? 'heart' : 'thumbs-up'}
                        size={12}
                        color={isLove ? COLORS.love : COLORS.like}
                      />
                      <Text
                        style={[
                          styles.artistChipText,
                          { color: isLove ? COLORS.love : COLORS.like },
                        ]}
                      >
                        {artist.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => (
          <EventCard
            event={item.event}
            artist={item.artist}
            venue={item.venue}
            distanceKm={item.distanceKm}
            travelBonusPoints={item.travelBonusPoints}
            onPressArtist={(artistId) =>
              navigation.navigate('ArtistDetail', { artistId })
            }
            onPressVenue={(venueId) =>
              navigation.navigate('VenueDetail', { venueId })
            }
            onToggleIntent={toggleEventIntent}
          />
        )}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="earth-outline" size={36} color={COLORS.textSubtle} />
            <Text style={styles.emptyTitle}>
              {savedArtists.length > 0
                ? 'Sin fechas en el catálogo mock todavía'
                : 'Todavía no tienes artistas guardados'}
            </Text>
            <Text style={styles.emptySubtitle}>
              {savedArtists.length > 0
                ? 'Tus artistas guardados arriba ya están listos para hacer match cuando conectemos fechas reales (Ticketmaster). Toca cualquiera para abrir Spotify o YouTube Live.'
                : onlyLove
                ? 'Prueba desactivando "Solo imprescindibles" o calibra tu perfil para añadir artistas love.'
                : 'Abre "Afinar perfil" para añadir tus artistas love y like.'}
            </Text>
            {savedArtists.length === 0 && (
              <Pressable onPress={openTuner} style={styles.tunerBtn}>
                <Ionicons name="sparkles" size={14} color="#FFFFFF" />
                <Text style={styles.tunerBtnText}>Afinar perfil</Text>
              </Pressable>
            )}
          </View>
        }
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  header: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 4,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: COLORS.text,
  },
  subtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  filterChipLoveActive: {
    backgroundColor: COLORS.loveSoft,
    borderColor: COLORS.love,
  },
  sortChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  filterText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  listContent: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xl,
  },
  savedSection: {
    marginBottom: SPACING.lg,
    gap: SPACING.xs,
  },
  savedTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  savedChipsRow: {
    gap: SPACING.xs,
    paddingVertical: 4,
  },
  artistChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  artistChipLove: {
    backgroundColor: COLORS.loveSoft,
    borderColor: COLORS.love,
  },
  artistChipLike: {
    backgroundColor: COLORS.likeSoft,
    borderColor: COLORS.like,
  },
  artistChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 40,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.text,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  tunerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: SPACING.xs,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
  },
  tunerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.78,
  },
});
