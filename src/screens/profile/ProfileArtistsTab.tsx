import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ArtistPreviewButton } from '../../components/ArtistPreviewControls';
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from '../../components/ArtistQuickActions';
import { BalatroVoteCard } from '../../components/GamificationEffects';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type { Artist } from '../../types';
import { profileSharedStyles } from './profileSharedStyles';

type ArtistTab = 'idol' | 'love' | 'like' | 'muted';

function normalizeQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export interface ProfileArtistsTabProps {
  artistBuckets: {
    idol: Artist[];
    love: Artist[];
    like: Artist[];
    muted: Artist[];
  };
  bottomPadding: number;
  onOpenArtist: (artistId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    target: ToggleableArtistStatus
  ) => void;
}

export const ProfileArtistsTab: React.FC<ProfileArtistsTabProps> = ({
  artistBuckets,
  bottomPadding,
  onOpenArtist,
  onToggleArtistStatus,
}) => {
  const [artistTab, setArtistTab] = useState<ArtistTab>(() => {
    if (artistBuckets.idol.length > 0) return 'idol';
    if (artistBuckets.love.length > 0) return 'love';
    if (artistBuckets.like.length > 0) return 'like';
    if (artistBuckets.muted.length > 0) return 'muted';
    return 'love';
  });
  const [query, setQuery] = useState('');

  const bucketArtists = artistBuckets[artistTab];
  const showSearchBar = bucketArtists.length > 5 || query.length > 0;

  const visibleArtists = useMemo(() => {
    const q = normalizeQuery(query);
    if (!q) return bucketArtists;
    return bucketArtists.filter(
      (artist) =>
        normalizeQuery(artist.name).includes(q) ||
        artist.tags.some((t) => normalizeQuery(t).includes(q))
    );
  }, [bucketArtists, query]);

  const keyExtractor = useCallback((item: Artist) => item.id, []);

  const renderArtistRow = useCallback(
    ({ item: artist }: { item: Artist }) => {
      const isMuted = artist.status === 'muted';
      return (
        <BalatroVoteCard
          entityId={artist.id}
          status={artist.status}
          style={[styles.artistCard, isMuted && styles.artistCardMuted]}
          borderRadius={RADIUS.md}
          chargeIntensity="row"
        >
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

          <ArtistQuickActions
            status={artist.status}
            onToggle={(target) => onToggleArtistStatus(artist.id, target)}
            variant="icons"
          />
        </BalatroVoteCard>
      );
    },
    [onOpenArtist, onToggleArtistStatus]
  );

  return (
    <View style={styles.container}>
      {/* Controles fijos: filtro Ídolo / Love / Like / No + búsqueda rápida */}
      <View style={styles.fixedControls}>
        <View style={styles.artistTabsRow}>
          <ArtistSegmentButton
            label={`Ídolo (${artistBuckets.idol.length})`}
            icon="star"
            active={artistTab === 'idol'}
            color={COLORS.idol}
            softBg={COLORS.idolSoft}
            onPress={() => setArtistTab('idol')}
          />
          <ArtistSegmentButton
            label={`Love (${artistBuckets.love.length})`}
            icon="heart"
            active={artistTab === 'love'}
            color={COLORS.love}
            softBg={COLORS.loveSoft}
            onPress={() => setArtistTab('love')}
          />
          <ArtistSegmentButton
            label={`Like (${artistBuckets.like.length})`}
            icon="thumbs-up"
            active={artistTab === 'like'}
            color={COLORS.like}
            softBg={COLORS.likeSoft}
            onPress={() => setArtistTab('like')}
          />
          <ArtistSegmentButton
            label={`No (${artistBuckets.muted.length})`}
            icon="thumbs-down"
            active={artistTab === 'muted'}
            color={COLORS.muted}
            softBg={COLORS.mutedSoft}
            onPress={() => setArtistTab('muted')}
          />
        </View>

        {showSearchBar && (
          <View style={styles.searchBar}>
            <Ionicons name="search" size={14} color={COLORS.textSubtle} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={`Filtrar entre ${bucketArtists.length} artistas o géneros...`}
              placeholderTextColor={COLORS.textSubtle}
              style={styles.searchInput}
              autoCorrect={false}
            />
            {query.length > 0 && (
              <Pressable onPress={() => setQuery('')} hitSlop={8}>
                <Ionicons
                  name="close-circle"
                  size={15}
                  color={COLORS.textSubtle}
                />
              </Pressable>
            )}
          </View>
        )}
      </View>

      {/* Lista independiente virtualizada con scroll propio */}
      <FlatList
        style={styles.list}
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
                ? 'Aún no tienes ídolos. Mantén pulsado el botón de Me gusta/Me flipa en cualquier artista para subirlo a ⭐ Ídolo.'
                : artistTab === 'love'
                ? 'Aún no tienes artistas imprescindibles (love). Usa el afinador o toca ❤️ en cualquier evento.'
                : artistTab === 'like'
                ? 'No tienes artistas en "Me gusta". Toca 👍 en eventos o en el afinador.'
                : 'No has silenciado ningún artista todavía.'}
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

interface ArtistSegmentButtonProps {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  active: boolean;
  color: string;
  softBg: string;
  onPress: () => void;
}

const ArtistSegmentButton: React.FC<ArtistSegmentButtonProps> = ({
  label,
  icon,
  active,
  color,
  softBg,
  onPress,
}) => (
  <Pressable
    onPress={onPress}
    style={({ pressed }) => [
      styles.segmentBtn,
      active && { backgroundColor: softBg, borderColor: color },
      pressed && profileSharedStyles.pressed,
    ]}
    accessibilityRole="tab"
    accessibilityState={{ selected: active }}
  >
    <Ionicons name={icon} size={13} color={active ? color : COLORS.textMuted} />
    <Text
      style={[styles.segmentText, active && { color, fontWeight: '700' }]}
      numberOfLines={1}
    >
      {label}
    </Text>
  </Pressable>
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  fixedControls: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
    gap: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  artistTabsRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    height: 36,
  },
  searchInput: {
    flex: 1,
    color: COLORS.text,
    fontSize: 13,
    paddingVertical: 0,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 10,
  },
  artistCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  artistCardMuted: {
    opacity: 0.72,
  },
  artistInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  artistName: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.text,
  },
  artistTags: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
});
