import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ToggleableArtistStatus } from '../../components/ArtistQuickActions';
import { EventCard } from '../../components/EventCard';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type {
  Event,
  EventIntent,
  PastFestivalSeries,
  ScoredEvent,
} from '../../types';
import { formatEventDate } from '../../utils/format';
import { profileSharedStyles } from './profileSharedStyles';

type EventsSubTab = 'upcoming' | 'past' | 'archive';

function normalizeQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export interface ProfileEventsTabProps {
  interestedEvents: ScoredEvent[];
  attendedEvents: ScoredEvent[];
  passedEvents: ScoredEvent[];
  festivalArchiveSeries: PastFestivalSeries[];
  eventsById: Record<string, Event>;
  homeCity: string;
  bottomPadding: number;
  onOpenEvent: (eventId: string, forDay?: string) => void;
  onOpenArtist: (artistId: string) => void;
  onOpenVenue: (venueId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    target: ToggleableArtistStatus
  ) => void;
  onToggleEventIntent: (eventId: string, intent: EventIntent) => void;
}

export const ProfileEventsTab: React.FC<ProfileEventsTabProps> = ({
  interestedEvents,
  attendedEvents,
  passedEvents,
  festivalArchiveSeries,
  eventsById,
  homeCity,
  bottomPadding,
  onOpenEvent,
  onOpenArtist,
  onOpenVenue,
  onToggleArtistStatus,
  onToggleEventIntent,
}) => {
  const [subTab, setSubTab] = useState<EventsSubTab>(() =>
    interestedEvents.length === 0 && attendedEvents.length > 0
      ? 'past'
      : 'upcoming'
  );
  const [showPassedEvents, setShowPassedEvents] = useState(false);
  const [archiveQuery, setArchiveQuery] = useState('');
  const [expandedArchiveFestId, setExpandedArchiveFestId] = useState<
    string | null
  >(null);

  const filteredArchiveSeries = useMemo(() => {
    const q = normalizeQuery(archiveQuery);
    if (!q) return festivalArchiveSeries;
    return festivalArchiveSeries.filter(
      (s) =>
        normalizeQuery(s.name).includes(q) ||
        normalizeQuery(s.city).includes(q)
    );
  }, [festivalArchiveSeries, archiveQuery]);

  const eventKeyExtractor = useCallback(
    (item: ScoredEvent) => item.event.id,
    []
  );

  const renderEventCard = useCallback(
    ({ item }: { item: ScoredEvent }) => (
      <EventCard
        scored={item}
        homeCity={homeCity}
        onPressEvent={onOpenEvent}
        onPressArtist={onOpenArtist}
        onPressVenue={onOpenVenue}
        onToggleArtistStatus={onToggleArtistStatus}
        onToggleIntent={onToggleEventIntent}
      />
    ),
    [
      homeCity,
      onOpenEvent,
      onOpenArtist,
      onOpenVenue,
      onToggleArtistStatus,
      onToggleEventIntent,
    ]
  );

  const archiveKeyExtractor = useCallback(
    (series: PastFestivalSeries) => series.id,
    []
  );

  const renderArchiveSeries = useCallback(
    ({ item: series }: { item: PastFestivalSeries }) => {
      const isOpen = expandedArchiveFestId === series.id;
      const years = series.editions.map((e) => e.year);
      const minY = Math.min(...years);
      const maxY = Math.max(...years);
      let attendedInSeries = 0;
      for (const ed of series.editions) {
        if (eventsById[`past-${series.id}-${ed.year}`]?.intent === 'attended') {
          attendedInSeries += 1;
        }
      }

      return (
        <View style={styles.archiveSeriesCard}>
          <Pressable
            onPress={() => setExpandedArchiveFestId(isOpen ? null : series.id)}
            style={styles.archiveSeriesHeader}
          >
            <View style={styles.archiveHeaderCol}>
              <View style={styles.archiveNameRow}>
                <Text style={styles.archiveSeriesName} numberOfLines={1}>
                  {series.name}
                </Text>
                {attendedInSeries > 0 && (
                  <View style={styles.archiveAttendedBadge}>
                    <Ionicons
                      name="checkmark-circle"
                      size={11}
                      color={COLORS.wouldGo}
                    />
                    <Text style={styles.archiveAttendedBadgeText}>
                      {attendedInSeries}
                    </Text>
                  </View>
                )}
              </View>
              <Text style={styles.archiveSeriesMeta}>
                {series.city} · {series.editions.length} ediciones ({minY}–
                {maxY})
              </Text>
            </View>
            <Ionicons
              name={isOpen ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={COLORS.textMuted}
            />
          </Pressable>

          {isOpen && (
            <View style={styles.archiveYearsWrap}>
              {series.editions.map((ed) => {
                const eventId = `past-${series.id}-${ed.year}`;
                const ev = eventsById[eventId];
                const attended = ev?.intent === 'attended';
                return (
                  <Pressable
                    key={eventId}
                    onPress={() => onOpenEvent(eventId)}
                    style={({ pressed }) => [
                      styles.archiveYearPill,
                      attended && styles.archiveYearPillAttended,
                      pressed && profileSharedStyles.pressed,
                    ]}
                  >
                    {attended && (
                      <Ionicons
                        name="checkmark-circle"
                        size={12}
                        color={COLORS.wouldGo}
                      />
                    )}
                    <Text
                      style={[
                        styles.archiveYearText,
                        attended && styles.archiveYearTextAttended,
                      ]}
                    >
                      {ed.year}
                    </Text>
                    <Text style={styles.archiveYearCount}>
                      ({ed.lineup.length})
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      );
    },
    [expandedArchiveFestId, eventsById, onOpenEvent]
  );

  const upcomingFooter =
    passedEvents.length > 0 ? (
      <View style={styles.passedBox}>
        <Pressable
          onPress={() => setShowPassedEvents((prev) => !prev)}
          style={styles.passedToggle}
        >
          <Text style={styles.passedToggleText}>
            {passedEvents.length}{' '}
            {passedEvents.length === 1
              ? 'evento descartado (Paso)'
              : 'eventos descartados (Paso)'}
          </Text>
          <Ionicons
            name={showPassedEvents ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={COLORS.textMuted}
          />
        </Pressable>

        {showPassedEvents &&
          passedEvents.map((item) => (
            <View key={item.event.id} style={styles.passedRow}>
              <Pressable
                onPress={() => onOpenEvent(item.event.id)}
                style={styles.passedInfo}
              >
                <Text style={styles.passedTitle} numberOfLines={1}>
                  {item.event.title}
                </Text>
                <Text style={styles.passedMeta} numberOfLines={1}>
                  {item.venue.name} · {formatEventDate(item.event.startsAt)}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => onToggleEventIntent(item.event.id, 'passed')}
                style={({ pressed }) => [
                  styles.restoreBtn,
                  pressed && profileSharedStyles.pressed,
                ]}
              >
                <Text style={styles.restoreBtnText}>Recuperar</Text>
              </Pressable>
            </View>
          ))}
      </View>
    ) : undefined;

  return (
    <View style={styles.container}>
      {/* Sub-tabs fijos: Próximos / Pasados / Archivo */}
      <View style={styles.fixedControls}>
        <View style={styles.subTabsRow}>
          <Pressable
            onPress={() => setSubTab('upcoming')}
            style={[
              styles.subTabBtn,
              subTab === 'upcoming' && styles.subTabBtnUpcomingActive,
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected: subTab === 'upcoming' }}
          >
            <MaterialCommunityIcons
              name="horse-variant"
              size={14}
              color={subTab === 'upcoming' ? COLORS.going : COLORS.textMuted}
            />
            <Text
              style={[
                styles.subTabText,
                subTab === 'upcoming' && {
                  color: COLORS.going,
                  fontWeight: '700',
                },
              ]}
              numberOfLines={1}
            >
              Próximos ({interestedEvents.length})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setSubTab('past')}
            style={[
              styles.subTabBtn,
              subTab === 'past' && styles.subTabBtnPastActive,
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected: subTab === 'past' }}
          >
            <Ionicons
              name="checkmark-circle"
              size={13}
              color={subTab === 'past' ? COLORS.wouldGo : COLORS.textMuted}
            />
            <Text
              style={[
                styles.subTabText,
                subTab === 'past' && {
                  color: COLORS.wouldGo,
                  fontWeight: '700',
                },
              ]}
              numberOfLines={1}
            >
              Pasados ({attendedEvents.length})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setSubTab('archive')}
            style={[
              styles.subTabBtn,
              subTab === 'archive' && styles.subTabBtnArchiveActive,
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected: subTab === 'archive' }}
          >
            <Ionicons
              name="albums-outline"
              size={13}
              color={subTab === 'archive' ? '#D8CEFF' : COLORS.textMuted}
            />
            <Text
              style={[
                styles.subTabText,
                subTab === 'archive' && {
                  color: '#EDE7FF',
                  fontWeight: '700',
                },
              ]}
              numberOfLines={1}
            >
              Archivo
            </Text>
          </Pressable>
        </View>

        {subTab === 'archive' && (
          <View style={styles.searchBar}>
            <Ionicons name="search" size={14} color={COLORS.textSubtle} />
            <TextInput
              value={archiveQuery}
              onChangeText={setArchiveQuery}
              placeholder="Buscar festival o ciudad en la hemeroteca..."
              placeholderTextColor={COLORS.textSubtle}
              style={styles.searchInput}
              autoCorrect={false}
            />
            {archiveQuery.length > 0 && (
              <Pressable onPress={() => setArchiveQuery('')} hitSlop={8}>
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

      {/* Lista independiente para cada sub-tab */}
      {subTab === 'upcoming' && (
        <FlatList
          key="events-upcoming"
          style={styles.list}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: bottomPadding },
          ]}
          data={interestedEvents}
          keyExtractor={eventKeyExtractor}
          renderItem={renderEventCard}
          ListEmptyComponent={
            <View style={profileSharedStyles.emptyCard}>
              <Text style={profileSharedStyles.emptyCardText}>
                Todavía no tienes próximos planes guardados. Pulsa "Me cuadra"
                en el Radar para seguir tus conciertos y calibrar tu disposición
                a viajar.
              </Text>
            </View>
          }
          ListFooterComponent={upcomingFooter}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews
        />
      )}

      {subTab === 'past' && (
        <FlatList
          key="events-past"
          style={styles.list}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: bottomPadding },
          ]}
          data={attendedEvents}
          keyExtractor={eventKeyExtractor}
          renderItem={renderEventCard}
          ListEmptyComponent={
            <View style={profileSharedStyles.emptyCard}>
              <Text style={profileSharedStyles.emptyCardText}>
                Aún no has marcado eventos pasados como "Fui". Abre la pestaña
                Archivo para marcar ediciones de festivales a las que has ido.
              </Text>
              <Pressable
                onPress={() => setSubTab('archive')}
                style={({ pressed }) => [
                  styles.emptyActionBtn,
                  pressed && profileSharedStyles.pressed,
                ]}
              >
                <Ionicons name="albums-outline" size={14} color="#D8CEFF" />
                <Text style={styles.emptyActionBtnText}>
                  Explorar archivo de festivales
                </Text>
              </Pressable>
            </View>
          }
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews
        />
      )}

      {subTab === 'archive' && (
        <FlatList
          key="events-archive"
          style={styles.list}
          contentContainerStyle={[
            styles.archiveListContent,
            { paddingBottom: bottomPadding },
          ]}
          data={filteredArchiveSeries}
          keyExtractor={archiveKeyExtractor}
          renderItem={renderArchiveSeries}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <Text style={styles.archiveIntroText}>
              Consulta carteles por año y marca "Fui" en tus ediciones para
              construir tu historial y reforzar festivales afines.
            </Text>
          }
          ListEmptyComponent={
            <View style={profileSharedStyles.emptyCard}>
              <Text style={profileSharedStyles.emptyCardText}>
                No hay festivales que coincidan con "{archiveQuery.trim()}".
              </Text>
            </View>
          }
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={7}
        />
      )}
    </View>
  );
};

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
  subTabsRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  subTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  subTabBtnUpcomingActive: {
    backgroundColor: COLORS.goingSoft,
    borderColor: COLORS.going,
  },
  subTabBtnPastActive: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: COLORS.wouldGo,
  },
  subTabBtnArchiveActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  subTabText: {
    fontSize: 11.5,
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
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
  },
  archiveListContent: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    gap: 8,
  },
  archiveIntroText: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 17,
    marginBottom: 4,
  },
  emptyActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 10,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.4)',
  },
  emptyActionBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#EDE7FF',
  },
  passedBox: {
    marginTop: SPACING.xs,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  passedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
  },
  passedToggleText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  passedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  passedInfo: {
    flex: 1,
    gap: 2,
  },
  passedTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  passedMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  restoreBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  restoreBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  archiveSeriesCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  archiveSeriesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  archiveHeaderCol: {
    flex: 1,
    gap: 2,
  },
  archiveNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  archiveSeriesName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
    flexShrink: 1,
  },
  archiveAttendedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.wouldGoSoft,
  },
  archiveAttendedBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  archiveSeriesMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  archiveYearsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 12,
    paddingBottom: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  archiveYearPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  archiveYearPillAttended: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: COLORS.wouldGo,
  },
  archiveYearText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  archiveYearTextAttended: {
    color: COLORS.wouldGo,
  },
  archiveYearCount: {
    fontSize: 10.5,
    color: COLORS.textSubtle,
  },
});
