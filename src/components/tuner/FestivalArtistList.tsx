import { Ionicons } from '@expo/vector-icons';
import React, { useCallback } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type { Artist } from '../../types';
import type {
  FestivalArtistCandidate,
  OnboardingFestivalSummary,
} from '../../utils/festivalOnboarding';
import { ArtistPreviewButton } from '../ArtistPreviewControls';
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from '../ArtistQuickActions';
import { BalatroVoteCard } from '../GamificationEffects';
import {
  FESTIVAL_MORE_STEP,
  resolveLiveArtist,
  tunerSharedStyles,
} from './tunerShared';

export interface CompactArtistRowProps {
  artist: Artist;
  metaLine: string;
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  onToggleArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
}

/**
 * Clean, distraction-free artist row for festival lineup rating (Tutorial & Festis tab):
 * Play on the left, name + genres in the middle, quick 👍/❤️ & 👎 on the right.
 */
export const CompactArtistRow: React.FC<CompactArtistRowProps> = ({
  artist,
  metaLine,
  artistsById,
  artistIdByNormName,
  onToggleArtist,
}) => {
  const live = resolveLiveArtist(artistsById, artistIdByNormName, artist);
  const isMuted = live.status === 'muted';
  const isIdol = live.status === 'idol';
  const isLove = live.status === 'love';
  const isLike = live.status === 'like';

  return (
    <BalatroVoteCard
      entityId={live.id}
      status={live.status}
      style={[
        styles.compactArtistCard,
        isIdol && styles.compactArtistCardIdol,
        isLove && styles.compactArtistCardLove,
        isLike && styles.compactArtistCardLike,
        isMuted && styles.compactArtistCardMuted,
      ]}
    >
      <View style={styles.compactArtistTop}>
        <ArtistPreviewButton artistName={live.name} size="sm" />
        <View style={styles.compactArtistInfo}>
          <Text style={styles.compactArtistName} numberOfLines={1}>
            {live.name}
          </Text>
          {metaLine.length > 0 && (
            <Text style={styles.compactArtistMeta} numberOfLines={1}>
              {metaLine}
            </Text>
          )}
        </View>
        <ArtistQuickActions
          status={live.status}
          onToggle={(target) => onToggleArtist(live, target)}
          variant="icons"
        />
      </View>
    </BalatroVoteCard>
  );
};

export interface FestivalGridProps {
  festivals: OnboardingFestivalSummary[];
  exploredIds: string[];
  onSelectFestival: (id: string) => void;
  tone: 'positive' | 'opposite';
}

/**
 * Dense wrapped festival name pills so the user sees 15-20 festivals at a glance.
 */
export const FestivalGrid: React.FC<FestivalGridProps> = ({
  festivals,
  exploredIds,
  onSelectFestival,
  tone,
}) => {
  const exploredSet = new Set(exploredIds);
  return (
    <View style={styles.festivalPillsWrap}>
      {festivals.map((fest) => {
        const explored = exploredSet.has(fest.id);
        return (
          <Pressable
            key={fest.id}
            onPress={() => onSelectFestival(fest.id)}
            style={({ pressed }) => [
              styles.festivalPill,
              explored &&
                (tone === 'opposite'
                  ? styles.festivalPillExploredOpposite
                  : styles.festivalPillExplored),
              pressed && tunerSharedStyles.pressed,
            ]}
          >
            {explored && (
              <Ionicons
                name="checkmark-circle"
                size={14}
                color={tone === 'opposite' ? COLORS.muted : COLORS.going}
              />
            )}
            <Text
              style={[
                styles.festivalPillName,
                explored &&
                  (tone === 'opposite'
                    ? styles.festivalPillNameOpposite
                    : styles.festivalPillNamePositive),
              ]}
              numberOfLines={1}
            >
              {fest.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

export interface FestivalSwitcherStripProps {
  festivals: OnboardingFestivalSummary[];
  activeFestivalId: string;
  exploredIds: string[];
  tone: 'positive' | 'opposite';
  onSelectFestival: (festivalId: string) => void;
  onOpenAllFestivals: () => void;
}

/**
 * Horizontal 1-tap festival switcher pinned above the lineup list so users
 * naturally hop between 2-3 festivals without having to navigate back.
 */
export const FestivalSwitcherStrip: React.FC<FestivalSwitcherStripProps> = ({
  festivals,
  activeFestivalId,
  exploredIds,
  tone,
  onSelectFestival,
  onOpenAllFestivals,
}) => {
  const exploredSet = new Set(exploredIds);
  const activeColor = tone === 'opposite' ? COLORS.muted : COLORS.going;
  const activeSoftBg =
    tone === 'opposite' ? COLORS.mutedSoft : COLORS.goingSoft;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.switcherContent}
      style={styles.switcherScroll}
    >
      {festivals.map((fest) => {
        const isActive = fest.id === activeFestivalId;
        const isExplored = exploredSet.has(fest.id);
        return (
          <Pressable
            key={fest.id}
            onPress={() => {
              if (!isActive) onSelectFestival(fest.id);
            }}
            style={({ pressed }) => [
              styles.switcherChip,
              isActive && {
                backgroundColor: activeSoftBg,
                borderColor: activeColor,
              },
              !isActive && isExplored && styles.switcherChipExplored,
              pressed && !isActive && tunerSharedStyles.pressed,
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
          >
            {isExplored && (
              <Ionicons
                name="checkmark-circle"
                size={12.5}
                color={isActive ? activeColor : COLORS.textMuted}
              />
            )}
            <Text
              style={[
                styles.switcherChipText,
                isActive && { color: activeColor, fontWeight: '800' },
              ]}
              numberOfLines={1}
            >
              {fest.name}
            </Text>
          </Pressable>
        );
      })}

      <Pressable
        onPress={onOpenAllFestivals}
        style={({ pressed }) => [
          styles.switcherSearchChip,
          pressed && tunerSharedStyles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel="Ver todos los festivales"
      >
        <Ionicons name="search" size={12.5} color="#D8CEFF" />
        <Text style={styles.switcherSearchText}>Todos</Text>
      </Pressable>
    </ScrollView>
  );
};

export interface FestivalArtistListProps {
  /** Key identifying the current lineup/mix so FlatList resets scroll cleanly on change. */
  listKey: string;
  switcherFestivals?: OnboardingFestivalSummary[];
  activeFestivalId?: string;
  exploredIds?: string[];
  candidates: FestivalArtistCandidate[];
  hasMore: boolean;
  variant: 'onboarding_liked' | 'onboarding_opposite' | 'rounds';
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  onSelectFestival?: (festivalId: string) => void;
  onOpenAllFestivals?: () => void;
  onToggleArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
  onLoadMore: () => void;
  // Rounds-mode only props
  hideRated?: boolean;
  onToggleHideRated?: () => void;
}

export const FestivalArtistList: React.FC<FestivalArtistListProps> = ({
  listKey,
  switcherFestivals = [],
  activeFestivalId = '',
  exploredIds = [],
  candidates,
  hasMore,
  variant,
  artistsById,
  artistIdByNormName,
  onSelectFestival,
  onOpenAllFestivals,
  onToggleArtist,
  onLoadMore,
  hideRated = false,
  onToggleHideRated,
}) => {
  const isOpposite = variant === 'onboarding_opposite';
  const isRounds = variant === 'rounds';
  const showSwitcher =
    switcherFestivals.length > 0 &&
    Boolean(onSelectFestival) &&
    Boolean(onOpenAllFestivals);

  const handleEndReached = useCallback(() => {
    if (hasMore) {
      onLoadMore();
    }
  }, [hasMore, onLoadMore]);

  const keyExtractor = useCallback(
    (item: FestivalArtistCandidate) => item.artist.id,
    []
  );

  const renderItem = useCallback(
    ({ item: cand }: { item: FestivalArtistCandidate }) => {
      const tagsText = cand.artist.tags.slice(0, 3).join(' · ');
      return (
        <View style={styles.rowSpacing}>
          <CompactArtistRow
            artist={cand.artist}
            metaLine={tagsText}
            artistsById={artistsById}
            artistIdByNormName={artistIdByNormName}
            onToggleArtist={onToggleArtist}
          />
        </View>
      );
    },
    [artistsById, artistIdByNormName, onToggleArtist]
  );

  const listFooter = hasMore ? (
    <Pressable
      onPress={onLoadMore}
      style={({ pressed }) => [
        styles.infiniteFooterBtn,
        pressed && tunerSharedStyles.pressed,
      ]}
    >
      <ActivityIndicator size="small" color={COLORS.accent} />
      <Text style={styles.infiniteFooterText}>
        Cargando más del cartel (+{FESTIVAL_MORE_STEP})…
      </Text>
    </Pressable>
  ) : candidates.length > 0 ? (
    <View style={styles.endOfListWrap}>
      <Ionicons
        name="checkmark-done-outline"
        size={14}
        color={COLORS.textSubtle}
      />
      <Text style={styles.endOfListText}>
        Fin del cartel · {candidates.length} artistas mostrados
      </Text>
    </View>
  ) : (
    <View style={styles.endOfListWrap}>
      <Text style={styles.endOfListText}>
        No quedan artistas sin valorar en este festival.
      </Text>
    </View>
  );

  return (
    <View style={styles.container}>
      {/* Tira fija superior solo en modo Festis del recalibrador (en el tutorial ya elegiste la mezcla) */}
      {(showSwitcher || (isRounds && onToggleHideRated)) && (
        <View style={styles.switcherBar}>
          {showSwitcher && onSelectFestival && onOpenAllFestivals && (
            <FestivalSwitcherStrip
              festivals={switcherFestivals}
              activeFestivalId={activeFestivalId}
              exploredIds={exploredIds}
              tone={isOpposite ? 'opposite' : 'positive'}
              onSelectFestival={onSelectFestival}
              onOpenAllFestivals={onOpenAllFestivals}
            />
          )}

          {isRounds && onToggleHideRated && (
            <Pressable
              onPress={onToggleHideRated}
              style={styles.hideRatedToggle}
            >
              <Ionicons
                name={hideRated ? 'checkbox' : 'square-outline'}
                size={14}
                color={COLORS.accent}
              />
              <Text style={styles.hideRatedText}>Ocultar ya valorados</Text>
            </Pressable>
          )}
        </View>
      )}

      <FlatList
        key={listKey}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={candidates}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        ListFooterComponent={listFooter}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.45}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xl,
  },
  rowSpacing: {
    marginBottom: 8,
  },
  festivalPillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  festivalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  festivalPillExplored: {
    borderColor: COLORS.going,
    backgroundColor: COLORS.goingSoft,
  },
  festivalPillExploredOpposite: {
    borderColor: COLORS.muted,
    backgroundColor: COLORS.mutedSoft,
  },
  festivalPillName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  festivalPillNamePositive: {
    color: COLORS.going,
  },
  festivalPillNameOpposite: {
    color: COLORS.muted,
  },
  switcherBar: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bg,
    paddingBottom: SPACING.xs,
  },
  switcherScroll: {
    flexGrow: 0,
  },
  switcherContent: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: 6,
    gap: 7,
    alignItems: 'center',
  },
  switcherChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  switcherChipExplored: {
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  switcherChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  switcherSearchChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.45)',
  },
  switcherSearchText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#EDE7FF',
  },
  hideRatedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    paddingBottom: 4,
  },
  hideRatedText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  compactArtistCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  compactArtistCardIdol: {
    borderColor: 'rgba(255, 184, 48, 0.7)',
    backgroundColor: 'rgba(255, 184, 48, 0.09)',
  },
  compactArtistCardLove: {
    borderColor: 'rgba(255, 77, 121, 0.55)',
    backgroundColor: 'rgba(255, 77, 121, 0.07)',
  },
  compactArtistCardLike: {
    borderColor: 'rgba(94, 211, 146, 0.45)',
    backgroundColor: 'rgba(94, 211, 146, 0.06)',
  },
  compactArtistCardMuted: {
    borderColor: 'rgba(224, 108, 117, 0.4)',
    opacity: 0.78,
  },
  compactArtistTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  compactArtistInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  compactArtistName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  compactArtistMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  infiniteFooterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  infiniteFooterText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  endOfListWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 14,
  },
  endOfListText: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
});
