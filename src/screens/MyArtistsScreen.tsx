import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { useAppState } from '../state/AppStateContext';
import { selectEuropeTourFeed } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

export const MyArtistsScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const { state, toggleEventIntent } = useAppState();
  const [onlyLove, setOnlyLove] = useState(false);
  const [sortBy, setSortBy] = useState<'relevance' | 'date'>('relevance');

  const tourEvents = useMemo(
    () => selectEuropeTourFeed(state, { onlyLove, sortBy }),
    [state, onlyLove, sortBy]
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>Mis Artistas · Europa</Text>
        <Text style={styles.subtitle}>
          Giras sin límite de distancia ({tourEvents.length} fechas)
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
            <Text style={styles.emptyTitle}>No hay fechas de gira visibles</Text>
            <Text style={styles.emptySubtitle}>
              {onlyLove
                ? 'Prueba desactivando "Solo imprescindibles" o marca más artistas como love.'
                : 'Marca artistas como love o like para seguir sus giras por Europa.'}
            </Text>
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
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 48,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.text,
  },
  emptySubtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.78,
  },
});
