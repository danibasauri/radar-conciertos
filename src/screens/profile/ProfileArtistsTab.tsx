import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ArtistPreviewButton } from '../../components/ArtistPreviewControls';
import { BalatroVoteCard } from '../../components/GamificationEffects';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from '../../components/RatingControls';
import { SignalBarsIcon } from '../../components/SignalBarsIcon';
import { useSignalFaderDragging } from '../../components/SignalFaderOverlay';
import { useAffinityPalette } from '../../state/paletteState';
import {
  COLORS,
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
  type ThermalLevel,
  type ThermalTierSpec,
} from '../../theme';
import type { Artist } from '../../types';
import { profileSharedStyles } from './profileSharedStyles';

export type ArtistTab = 'idol' | 'love' | 'like' | 'muted';

function normalizeQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function getThermalBarColor(
  status: Artist['status'],
  thermal: Record<ThermalLevel, ThermalTierSpec>
): string {
  if (status === 'idol') return thermal.peak.solid;
  if (status === 'love') return thermal.hot.solid;
  if (status === 'like') return thermal.warm.solid;
  if (status === 'muted') return thermal.discard.solid;
  return COLORS.border;
}

export interface ProfileArtistsTabProps {
  artistBuckets: {
    idol: Artist[];
    love: Artist[];
    like: Artist[];
    muted: Artist[];
  };
  artistsById: Record<string, Artist>;
  initialTab?: ArtistTab;
  bottomPadding: number;
  onOpenArtist: (artistId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    target: ToggleableArtistStatus
  ) => void;
}

export const ProfileArtistsTab: React.FC<ProfileArtistsTabProps> = ({
  artistBuckets,
  artistsById,
  initialTab,
  bottomPadding,
  onOpenArtist,
  onToggleArtistStatus,
}) => {
  const { thermal } = useAffinityPalette();
  const isFaderDragging = useSignalFaderDragging();
  const [artistTab, setArtistTab] = useState<ArtistTab>(() => {
    if (initialTab) return initialTab;
    if (artistBuckets.idol.length > 0) return 'idol';
    if (artistBuckets.love.length > 0) return 'love';
    if (artistBuckets.like.length > 0) return 'like';
    if (artistBuckets.muted.length > 0) return 'muted';
    return 'love';
  });
  const [query, setQuery] = useState('');

  const bucketArtists = artistBuckets[artistTab];

  // Freeze displayed artist IDs per active tab so re-rating an artist updates its
  // bars and left stripe in place instead of vanishing under the user's finger.
  // Switching tabs cleanly snaps to the new bucket's live members.
  const frozenTabIdsRef = useRef<{ tab: ArtistTab; ids: string[] } | null>(null);
  const pinnedBucketArtists = useMemo(() => {
    if (!frozenTabIdsRef.current || frozenTabIdsRef.current.tab !== artistTab) {
      frozenTabIdsRef.current = {
        tab: artistTab,
        ids: bucketArtists.map((a) => a.id),
      };
      return bucketArtists;
    }

    const ordered: Artist[] = [];
    const seen = new Set<string>();
    for (const id of frozenTabIdsRef.current.ids) {
      if (seen.has(id)) continue;
      const liveArtist = artistsById[id];
      if (!liveArtist) continue;
      ordered.push(liveArtist);
      seen.add(id);
    }
    for (const artist of bucketArtists) {
      if (seen.has(artist.id)) continue;
      ordered.push(artist);
      seen.add(artist.id);
      frozenTabIdsRef.current.ids.push(artist.id);
    }
    return ordered;
  }, [artistTab, bucketArtists, artistsById]);

  const showSearchBar = pinnedBucketArtists.length > 5 || query.length > 0;

  const visibleArtists = useMemo(() => {
    const q = normalizeQuery(query);
    if (!q) return pinnedBucketArtists;
    return pinnedBucketArtists.filter(
      (artist) =>
        normalizeQuery(artist.name).includes(q) ||
        artist.tags.some((t) => normalizeQuery(t).includes(q))
    );
  }, [pinnedBucketArtists, query]);

  const keyExtractor = useCallback((item: Artist) => item.id, []);

  const renderArtistRow = useCallback(
    ({ item: artist }: { item: Artist }) => {
      const isMuted = artist.status === 'muted';
      const barColor = getThermalBarColor(artist.status, thermal);
      return (
        <BalatroVoteCard
          entityId={artist.id}
          status={artist.status}
          style={[styles.artistCard, isMuted && styles.artistCardMuted]}
        >
          <View style={[styles.rowThermalBar, { backgroundColor: barColor }]} />
          <View style={styles.artistCardInner}>
            <ArtistPreviewButton artistName={artist.name} size="sm" />

            <Pressable
              onPress={() => onOpenArtist(artist.id)}
              style={({ pressed }) => [
                styles.artistInfo,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Text style={styles.artistName} numberOfLines={1}>
                {artist.name}
              </Text>
              {artist.tags.length > 0 && (
                <Text style={styles.artistTags} numberOfLines={1}>
                  {artist.tags.slice(0, 3).join(' · ')}
                </Text>
              )}
            </Pressable>

            <RatingControls
              status={artist.status}
              onToggle={(target) => onToggleArtistStatus(artist.id, target)}
              artistName={artist.name}
              variant="icons"
            />
          </View>
        </BalatroVoteCard>
      );
    },
    [onOpenArtist, onToggleArtistStatus, thermal]
  );

  return (
    <View style={styles.container}>
      {/* Filtros térmicos con SignalBarsIcon y subrayado de paleta activa */}
      <View style={styles.filterTabsRow} accessibilityRole="tablist">
        <ThermalFilterTab
          label="OBSESIÓN"
          count={artistBuckets.idol.length}
          active={artistTab === 'idol'}
          color={thermal.peak.solid}
          icon={
            <SignalBarsIcon
              status="idol"
              size="sm"
              dimmed={artistTab !== 'idol'}
            />
          }
          onPress={() => setArtistTab('idol')}
        />
        <ThermalFilterTab
          label="ME FLIPA"
          count={artistBuckets.love.length}
          active={artistTab === 'love'}
          color={thermal.hot.solid}
          icon={
            <SignalBarsIcon
              status="love"
              size="sm"
              dimmed={artistTab !== 'love'}
            />
          }
          onPress={() => setArtistTab('love')}
        />
        <ThermalFilterTab
          label="ME VA"
          count={artistBuckets.like.length}
          active={artistTab === 'like'}
          color={thermal.warm.solid}
          icon={
            <SignalBarsIcon
              status="like"
              size="sm"
              dimmed={artistTab !== 'like'}
            />
          }
          onPress={() => setArtistTab('like')}
        />
        <ThermalFilterTab
          label="SILENCIO"
          count={artistBuckets.muted.length}
          active={artistTab === 'muted'}
          color={COLORS.discardFeedback}
          icon={
            <SignalBarsIcon
              status="muted"
              size="sm"
              dimmed={artistTab !== 'muted'}
            />
          }
          onPress={() => setArtistTab('muted')}
        />
      </View>

      {showSearchBar && (
        <View style={styles.searchWrap}>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={14} color={COLORS.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={`Filtrar entre ${bucketArtists.length} artistas o géneros...`}
              placeholderTextColor={COLORS.textMuted}
              style={styles.searchInput}
              autoCorrect={false}
            />
            {query.length > 0 && (
              <Pressable onPress={() => setQuery('')} hitSlop={8}>
                <Ionicons
                  name="close-circle"
                  size={15}
                  color={COLORS.textMuted}
                />
              </Pressable>
            )}
          </View>
        </View>
      )}

      {/* Lista independiente virtualizada */}
      <FlatList
        style={styles.list}
        scrollEnabled={!isFaderDragging}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: bottomPadding },
        ]}
        data={visibleArtists}
        keyExtractor={keyExtractor}
        renderItem={renderArtistRow}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <View style={profileSharedStyles.emptyCard}>
            <Text style={profileSharedStyles.emptyCardText}>
              {query.trim().length > 0
                ? `No hay coincidencias para "${query.trim()}" en esta lista.`
                : artistTab === 'idol'
                ? 'Aún no tienes artistas en OBSESIÓN. Mantén y desliza hacia arriba en las barras de señal (o toca) para subir un artista al máximo.'
                : artistTab === 'love'
                ? 'Aún no tienes artistas en ME FLIPA. Usa el Afinador o desliza hacia arriba en las barras de señal de cualquier artista.'
                : artistTab === 'like'
                ? 'No tienes artistas en ME VA. Valora artistas desde el Radar, el Afinador o el buscador.'
                : 'No has puesto ningún artista en OFF todavía. Desliza hacia abajo en las barras de señal para silenciar lo que no va contigo.'}
            </Text>
          </View>
        }
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews
      />
    </View>
  );
};

interface ThermalFilterTabProps {
  label: string;
  count: number;
  active: boolean;
  color: string;
  icon: React.ReactNode;
  onPress: () => void;
}

const ThermalFilterTab: React.FC<ThermalFilterTabProps> = ({
  label,
  count,
  active,
  color,
  icon,
  onPress,
}) => (
  <Pressable
    onPress={onPress}
    style={({ pressed }) => [
      styles.filterTab,
      active && { borderBottomColor: color },
      pressed && profileSharedStyles.pressed,
    ]}
    accessibilityRole="tab"
    accessibilityState={{ selected: active }}
  >
    <View style={styles.filterTabTop}>
      {icon}
      <Text
        style={[
          styles.filterTabCount,
          active && { color: COLORS.textPrimary },
        ]}
        numberOfLines={1}
      >
        {count}
      </Text>
    </View>
    <Text
      style={[
        styles.filterTabLabel,
        active && [styles.filterTabLabelActive, { color }],
      ]}
      numberOfLines={1}
    >
      {label}
    </Text>
  </Pressable>
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  filterTabsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  filterTab: {
    flex: 1,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 9,
    paddingHorizontal: 4,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    marginBottom: -1,
  },
  filterTabTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 16,
  },
  filterTabLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: 0.65,
    color: COLORS.textMuted,
  },
  filterTabLabelActive: {
    fontFamily: FONT_FAMILIES.displayBold,
  },
  filterTabCount: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    lineHeight: 15,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  searchWrap: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    height: 42,
  },
  searchInput: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 15,
    paddingVertical: 0,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 11,
  },
  artistCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  rowThermalBar: {
    width: LAYOUT.thermalBarWidth,
  },
  artistCardMuted: {
    opacity: 0.52,
  },
  artistCardInner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  artistInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  artistName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20,
    lineHeight: 23,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
  },
  artistTags: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
});
