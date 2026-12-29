import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type { Artist, Event, Venue } from '../../types';
import {
  getArtistEventsSummary,
  type FestivalArtistCandidate,
  type OnboardingFestivalSummary,
  type UpcomingEventsByArtistKey,
} from '../../utils/festivalOnboarding';
import {
  ArtistPreviewButton,
  ArtistPreviewInlineBar,
} from '../ArtistPreviewControls';
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from '../ArtistQuickActions';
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
  eventsById: Record<string, Event>;
  venuesById: Record<string, Venue>;
  todayKey: string;
  upcomingEventsIndex: UpcomingEventsByArtistKey;
  expandedEventsArtistId: string | null;
  onToggleExpandEvents: (artistId: string | null) => void;
  onToggleArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
  badgeText?: string;
  badgeTone?: 'positive' | 'negative' | 'neutral';
}

export const CompactArtistRow: React.FC<CompactArtistRowProps> = ({
  artist,
  metaLine,
  artistsById,
  artistIdByNormName,
  eventsById,
  venuesById,
  todayKey,
  upcomingEventsIndex,
  expandedEventsArtistId,
  onToggleExpandEvents,
  onToggleArtist,
  badgeText,
  badgeTone,
}) => {
  const live = resolveLiveArtist(artistsById, artistIdByNormName, artist);
  const isMuted = live.status === 'muted';
  const isLove = live.status === 'love';
  const isLike = live.status === 'like';
  const isExpanded = expandedEventsArtistId === live.id;
  const eventsSummary = getArtistEventsSummary(
    live,
    eventsById,
    venuesById,
    todayKey,
    upcomingEventsIndex
  );
  const pillText = eventsSummary.pillLabel ?? badgeText ?? null;
  const pillIsClickable =
    eventsSummary.upcoming.length > 0 || eventsSummary.pastFestivals.length > 0;
  const pillPositive = eventsSummary.hasUpcoming || badgeTone === 'positive';
  const pillNegative = !eventsSummary.hasUpcoming && badgeTone === 'negative';

  return (
    <View
      style={[
        styles.compactArtistCard,
        isLove && styles.compactArtistCardLove,
        isLike && styles.compactArtistCardLike,
        isMuted && styles.compactArtistCardMuted,
      ]}
    >
      <View style={styles.compactArtistTop}>
        <ArtistPreviewButton artistName={live.name} size="sm" />
        <View style={styles.compactArtistInfo}>
          <View style={styles.compactArtistNameRow}>
            <Text style={styles.compactArtistName} numberOfLines={1}>
              {live.name}
            </Text>
            {pillText && (
              <Pressable
                disabled={!pillIsClickable}
                onPress={() => onToggleExpandEvents(isExpanded ? null : live.id)}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.miniBadge,
                  pillPositive && styles.miniBadgePositive,
                  pillNegative && styles.miniBadgeNegative,
                  isExpanded && styles.miniBadgeExpanded,
                  pressed && pillIsClickable && tunerSharedStyles.pressed,
                ]}
              >
                <Ionicons
                  name={
                    eventsSummary.hasUpcoming
                      ? 'calendar-outline'
                      : 'albums-outline'
                  }
                  size={10}
                  color={
                    pillPositive
                      ? COLORS.going
                      : pillNegative
                      ? COLORS.muted
                      : COLORS.textMuted
                  }
                />
                <Text
                  style={[
                    styles.miniBadgeText,
                    pillPositive && styles.miniBadgeTextPositive,
                    pillNegative && styles.miniBadgeTextNegative,
                  ]}
                  numberOfLines={1}
                >
                  {pillText}
                </Text>
              </Pressable>
            )}
          </View>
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

      {isExpanded && pillIsClickable && (
        <View style={styles.artistEventsDrawer}>
          {eventsSummary.upcoming.length > 0 && (
            <View style={styles.artistEventsGroup}>
              <Text style={styles.artistEventsGroupTitle}>Próximas fechas</Text>
              {eventsSummary.upcoming.map((u) => (
                <Text
                  key={u.eventId}
                  style={styles.artistEventsLine}
                  numberOfLines={1}
                >
                  • {u.dateLabel} · {u.venueLabel || u.title}
                </Text>
              ))}
            </View>
          )}
          {eventsSummary.pastFestivals.length > 0 && (
            <View style={styles.artistEventsGroup}>
              <Text style={styles.artistEventsGroupTitle}>
                Festivales en archivo
              </Text>
              {eventsSummary.pastFestivals.map((pf) => (
                <Text
                  key={pf.festivalName}
                  style={styles.artistEventsLine}
                  numberOfLines={1}
                >
                  • {pf.festivalName} ({pf.years.slice(0, 4).join(', ')})
                </Text>
              ))}
            </View>
          )}
        </View>
      )}

      <ArtistPreviewInlineBar artistNames={live.name} />
    </View>
  );
};

export interface FestivalGridProps {
  festivals: OnboardingFestivalSummary[];
  exploredIds: string[];
  onSelectFestival: (id: string) => void;
  tone: 'positive' | 'opposite';
}

export const FestivalGrid: React.FC<FestivalGridProps> = ({
  festivals,
  exploredIds,
  onSelectFestival,
  tone,
}) => {
  const exploredSet = new Set(exploredIds);
  return (
    <View style={styles.festivalGrid}>
      {festivals.map((fest) => {
        const explored = exploredSet.has(fest.id);
        return (
          <Pressable
            key={fest.id}
            onPress={() => onSelectFestival(fest.id)}
            style={({ pressed }) => [
              styles.festivalCard,
              explored &&
                (tone === 'opposite'
                  ? styles.festivalCardExploredOpposite
                  : styles.festivalCardExplored),
              pressed && tunerSharedStyles.pressed,
            ]}
          >
            <View style={styles.festivalCardHeader}>
              <Text style={styles.festivalCardName} numberOfLines={1}>
                {fest.name}
              </Text>
              {explored && (
                <Ionicons
                  name="checkmark-circle"
                  size={15}
                  color={tone === 'opposite' ? COLORS.muted : COLORS.going}
                />
              )}
            </View>
            <Text style={styles.festivalCardCity} numberOfLines={1}>
              {fest.city} · {fest.editionsCount} eds
            </Text>
            <Text style={styles.festivalCardScene} numberOfLines={1}>
              {fest.sceneLabel}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

export interface FestivalArtistListProps {
  festival: OnboardingFestivalSummary;
  candidates: FestivalArtistCandidate[];
  variant: 'onboarding_liked' | 'onboarding_opposite' | 'rounds';
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  eventsById: Record<string, Event>;
  venuesById: Record<string, Venue>;
  todayKey: string;
  upcomingEventsIndex: UpcomingEventsByArtistKey;
  expandedEventsArtistId: string | null;
  onToggleExpandEvents: (artistId: string | null) => void;
  onToggleArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
  onLoadMore: () => void;
  // Rounds-mode only props
  hideRated?: boolean;
  onToggleHideRated?: () => void;
  onChangeFestival?: () => void;
}

export const FestivalArtistList: React.FC<FestivalArtistListProps> = ({
  festival,
  candidates,
  variant,
  artistsById,
  artistIdByNormName,
  eventsById,
  venuesById,
  todayKey,
  upcomingEventsIndex,
  expandedEventsArtistId,
  onToggleExpandEvents,
  onToggleArtist,
  onLoadMore,
  hideRated = false,
  onToggleHideRated,
  onChangeFestival,
}) => {
  const isOpposite = variant === 'onboarding_opposite';
  const isRounds = variant === 'rounds';

  return (
    <>
      <View
        style={[
          styles.festivalActiveBanner,
          isOpposite && styles.festivalActiveBannerOpposite,
        ]}
      >
        <View style={styles.festivalActiveTop}>
          <Text style={styles.festivalActiveTitle}>{festival.name}</Text>
          {isRounds && onChangeFestival ? (
            <Pressable onPress={onChangeFestival} style={styles.changeFestBtn}>
              <Text style={styles.changeFestBtnText}>Cambiar</Text>
            </Pressable>
          ) : (
            <Text style={styles.festivalActiveMeta}>
              {festival.city} · {festival.minYear}–{festival.maxYear}
            </Text>
          )}
        </View>
        <Text style={styles.festivalActiveHint}>
          {isRounds
            ? `${festival.city} · ${festival.sceneLabel}`
            : isOpposite
            ? 'Marca 👎 en los que NO quieres que salgan en tu Radar (y 👍/❤️ si alguno sí te gusta).'
            : '1 toque en 👍 = Me gusta · 2 toques = ❤️ Me flipa · 👎 si no te encaja.'}
        </Text>
        {isRounds && onToggleHideRated && (
          <Pressable
            onPress={onToggleHideRated}
            style={styles.hideRatedToggle}
          >
            <Ionicons
              name={hideRated ? 'checkbox' : 'square-outline'}
              size={15}
              color={COLORS.accent}
            />
            <Text style={styles.hideRatedText}>
              Ocultar artistas ya valorados
            </Text>
          </Pressable>
        )}
      </View>

      <View style={tunerSharedStyles.compactList}>
        {candidates.map((cand) => {
          const tagsText = cand.artist.tags.slice(0, 3).join(' · ');
          return (
            <CompactArtistRow
              key={cand.artist.id}
              artist={cand.artist}
              metaLine={tagsText}
              artistsById={artistsById}
              artistIdByNormName={artistIdByNormName}
              eventsById={eventsById}
              venuesById={venuesById}
              todayKey={todayKey}
              upcomingEventsIndex={upcomingEventsIndex}
              expandedEventsArtistId={expandedEventsArtistId}
              onToggleExpandEvents={onToggleExpandEvents}
              onToggleArtist={onToggleArtist}
            />
          );
        })}
      </View>

      <Pressable
        onPress={onLoadMore}
        style={({ pressed }) => [
          tunerSharedStyles.loadMoreBtn,
          pressed && tunerSharedStyles.pressed,
        ]}
      >
        <Ionicons name="add-circle-outline" size={16} color="#D8CEFF" />
        <Text style={tunerSharedStyles.loadMoreBtnText}>
          {isRounds
            ? `Ver ${FESTIVAL_MORE_STEP} artistas más`
            : `Ver ${FESTIVAL_MORE_STEP} artistas más de ${festival.name}`}
        </Text>
      </Pressable>
    </>
  );
};

const styles = StyleSheet.create({
  festivalGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  festivalCard: {
    width: '48.2%',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 11,
    gap: 3,
  },
  festivalCardExplored: {
    borderColor: COLORS.going,
    backgroundColor: 'rgba(66, 211, 146, 0.08)',
  },
  festivalCardExploredOpposite: {
    borderColor: COLORS.muted,
    backgroundColor: 'rgba(224, 108, 117, 0.08)',
  },
  festivalCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  festivalCardName: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  festivalCardCity: {
    fontSize: 11,
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  festivalCardScene: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  festivalActiveBanner: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.accent,
    padding: SPACING.md,
    marginBottom: SPACING.md,
    gap: 4,
  },
  festivalActiveBannerOpposite: {
    borderColor: COLORS.muted,
    backgroundColor: 'rgba(224, 108, 117, 0.08)',
  },
  festivalActiveTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  festivalActiveTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
    flex: 1,
  },
  festivalActiveMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  festivalActiveHint: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 17.5,
  },
  changeFestBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  changeFestBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  hideRatedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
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
    gap: 6,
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
  compactArtistNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  compactArtistName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
    flexShrink: 1,
  },
  compactArtistMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  miniBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    maxWidth: '52%',
  },
  miniBadgePositive: {
    backgroundColor: COLORS.goingSoft,
    borderColor: 'rgba(45, 212, 191, 0.35)',
  },
  miniBadgeNegative: {
    backgroundColor: COLORS.mutedSoft,
    borderColor: 'rgba(224, 108, 117, 0.35)',
  },
  miniBadgeExpanded: {
    borderColor: COLORS.accent,
  },
  miniBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: COLORS.textMuted,
    flexShrink: 1,
  },
  miniBadgeTextPositive: {
    color: COLORS.going,
  },
  miniBadgeTextNegative: {
    color: COLORS.muted,
  },
  artistEventsDrawer: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  artistEventsGroup: {
    gap: 2,
  },
  artistEventsGroupTitle: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#D8CEFF',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  artistEventsLine: {
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
});
