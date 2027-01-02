import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useAffinityPalette } from '../../state/paletteState';
import {
  COLORS,
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
  THERMAL,
  type ThermalLevel,
  type ThermalTierSpec,
} from '../../theme';
import type { Artist, ArtistStatus } from '../../types';
import type {
  FestivalArtistCandidate,
  OnboardingFestivalSummary,
} from '../../utils/festivalOnboarding';
import { ArtistPreviewButton } from '../ArtistPreviewControls';
import { BalatroVoteCard, ThermalBarFoil } from '../GamificationEffects';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from '../RatingControls';
import { useSignalFaderDragging } from '../SignalFaderOverlay';
import {
  FESTIVAL_MORE_STEP,
  resolveLiveArtist,
  tunerSharedStyles,
} from './tunerShared';

export function getArtistThermalBarColor(
  status: ArtistStatus,
  thermal: Record<ThermalLevel, ThermalTierSpec> = THERMAL
): string {
  if (status === 'idol') return thermal.peak.solid;
  if (status === 'love') return thermal.hot.solid;
  if (status === 'like') return thermal.warm.solid;
  if (status === 'muted') return thermal.discard.solid;
  return COLORS.border;
}

export interface CompactArtistRowProps {
  artist: Artist;
  metaLine: string;
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  onToggleArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
}

/**
 * Clean industrial artist row for onboarding (Steps 2 & 4) & Festis tab:
 * 4px left thermal bar, inline square Play button, name + genres, RatingControls.
 */
export const CompactArtistRow: React.FC<CompactArtistRowProps> = ({
  artist,
  metaLine,
  artistsById,
  artistIdByNormName,
  onToggleArtist,
}) => {
  const { thermal } = useAffinityPalette();
  const live = resolveLiveArtist(artistsById, artistIdByNormName, artist);
  const isMuted = live.status === 'muted';
  const barColor = getArtistThermalBarColor(live.status, thermal);
  const [barFoilKey, setBarFoilKey] = useState(0);
  const prevRef = useRef<{ id: string; status: ArtistStatus }>({
    id: live.id,
    status: live.status,
  });

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { id: live.id, status: live.status };
    if (
      prev.id === live.id &&
      live.status === 'idol' &&
      prev.status !== 'idol'
    ) {
      setBarFoilKey((k) => k + 1);
    }
  }, [live.id, live.status]);

  return (
    <BalatroVoteCard
      entityId={live.id}
      status={live.status}
      style={[
        styles.compactArtistCard,
        isMuted && styles.compactArtistCardMuted,
      ]}
    >
      <View style={[styles.thermalBar, { backgroundColor: barColor }]}>
        <ThermalBarFoil triggerKey={barFoilKey} />
      </View>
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
        <RatingControls
          status={live.status}
          onToggle={(target) => onToggleArtist(live, target)}
          artistName={live.name}
          variant="icons"
        />
      </View>
    </BalatroVoteCard>
  );
};

export interface FestivalSelectionListProps {
  festivals: OnboardingFestivalSummary[];
  selectedIds: string[];
  onToggleFestival: (id: string) => void;
  tone: 'positive' | 'opposite';
}

/**
 * Unified industrial vertical festival list used in BOTH Step 1 (liked) and Step 3 (opposite):
 * Surface #0F0F13, 1px #1F1F26 border, genre subtitle, minimalist square selection indicator.
 * Selected state: Stark White #FFFFFF (Step 1) or discreet #FF244C border/accent (Step 3).
 */
export const FestivalSelectionList: React.FC<FestivalSelectionListProps> = ({
  festivals,
  selectedIds,
  onToggleFestival,
  tone,
}) => {
  const selectedSet = new Set(selectedIds);
  const isOpposite = tone === 'opposite';

  return (
    <View style={styles.festivalList}>
      {festivals.map((fest) => {
        const selected = selectedSet.has(fest.id);
        return (
          <Pressable
            key={fest.id}
            onPress={() => onToggleFestival(fest.id)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            style={({ pressed }) => [
              styles.festivalRow,
              selected &&
                (isOpposite
                  ? styles.festivalRowSelectedOpposite
                  : styles.festivalRowSelectedPositive),
              pressed && tunerSharedStyles.pressed,
            ]}
          >
            <View style={styles.festivalRowInfo}>
              <Text style={styles.festivalRowTitle} numberOfLines={1}>
                {fest.name}
              </Text>
              {fest.sceneLabel.length > 0 && (
                <Text style={styles.festivalRowScene} numberOfLines={1}>
                  {fest.sceneLabel}
                </Text>
              )}
            </View>
            <View
              style={[
                styles.squareIndicator,
                selected &&
                  (isOpposite
                    ? styles.squareIndicatorOpposite
                    : styles.squareIndicatorPositive),
              ]}
            >
              {selected && (
                <Ionicons
                  name={isOpposite ? 'close' : 'checkmark-sharp'}
                  size={13}
                  color={isOpposite ? COLORS.accent : COLORS.onAccent}
                />
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
};

export interface FestivalGridProps {
  festivals: OnboardingFestivalSummary[];
  exploredIds: string[];
  onSelectFestival: (id: string) => void;
  tone: 'positive' | 'opposite';
}

/**
 * Backwards-compatible wrapper rendering the unified industrial vertical festival list.
 */
export const FestivalGrid: React.FC<FestivalGridProps> = ({
  festivals,
  exploredIds,
  onSelectFestival,
  tone,
}) => (
  <FestivalSelectionList
    festivals={festivals}
    selectedIds={exploredIds}
    onToggleFestival={onSelectFestival}
    tone={tone}
  />
);

export interface FestivalSwitcherStripProps {
  festivals: OnboardingFestivalSummary[];
  activeFestivalId: string;
  exploredIds: string[];
  tone: 'positive' | 'opposite';
  onSelectFestival: (festivalId: string) => void;
  onOpenAllFestivals: () => void;
}

/**
 * Horizontal 1-tap festival switcher pinned above the lineup list in rounds mode.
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
  const activeColor =
    tone === 'opposite' ? COLORS.discardFeedback : COLORS.accent;
  const activeSoftBg =
    tone === 'opposite' ? COLORS.discardFeedbackSoft : COLORS.accentSoft;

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
                name="checkmark-sharp"
                size={12}
                color={isActive ? activeColor : COLORS.textMuted}
              />
            )}
            <Text
              style={[
                styles.switcherChipText,
                isActive && [styles.switcherChipTextActive, { color: activeColor }],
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
        <Ionicons name="search" size={12.5} color={COLORS.textPrimary} />
        <Text style={styles.switcherSearchText}>TODOS</Text>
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
  const isFaderDragging = useSignalFaderDragging();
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
        color={COLORS.textMuted}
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
        scrollEnabled={!isFaderDragging}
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
    paddingTop: 10,
    paddingBottom: SPACING.xl,
  },
  rowSpacing: {
    marginBottom: 11,
  },
  festivalList: {
    gap: 10,
    marginBottom: SPACING.md,
  },
  festivalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 15,
    paddingVertical: 13,
  },
  festivalRowSelectedPositive: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.surfaceElevated,
  },
  festivalRowSelectedOpposite: {
    borderColor: COLORS.discardFeedback,
    backgroundColor: COLORS.discardFeedbackSoft,
  },
  festivalRowInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  festivalRowTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20.5,
    lineHeight: 24,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
  },
  festivalRowScene: {
    fontSize: 13.5,
    lineHeight: 18,
    color: COLORS.textSecondary,
  },
  squareIndicator: {
    width: 18,
    height: 18,
    borderRadius: RADIUS.xs,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  squareIndicatorPositive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  squareIndicatorOpposite: {
    backgroundColor: COLORS.discardFeedback,
    borderColor: COLORS.discardFeedback,
  },
  switcherBar: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.background,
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
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  switcherChipExplored: {
    borderColor: COLORS.borderStrong,
  },
  switcherChipText: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 13,
    letterSpacing: 0.4,
    color: COLORS.textSecondary,
  },
  switcherChipTextActive: {
    fontFamily: FONT_FAMILIES.displayBold,
  },
  switcherSearchChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  switcherSearchText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    letterSpacing: 0.7,
    color: COLORS.textPrimary,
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
    color: COLORS.textSecondary,
    fontWeight: '600',
  },
  compactArtistCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  compactArtistCardMuted: {
    opacity: 0.52,
  },
  thermalBar: {
    width: LAYOUT.thermalBarWidth,
  },
  compactArtistTop: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  compactArtistInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  compactArtistName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20,
    lineHeight: 23,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
  },
  compactArtistMeta: {
    fontSize: 13,
    color: COLORS.textMuted,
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
    ...TABULAR_NUMS,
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
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
});
