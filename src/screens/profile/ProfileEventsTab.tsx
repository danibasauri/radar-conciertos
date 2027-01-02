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
import { EventCard } from '../../components/EventCard';
import type { ToggleableArtistStatus } from '../../components/RatingControls';
import { useSignalFaderDragging } from '../../components/SignalFaderOverlay';
import {
  UnderlineTabs,
  type UnderlineTabItem,
} from '../../components/UnderlineTabs';
import {
  COLORS,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
} from '../../theme';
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
  onToggleArtistStatus,
  onToggleEventIntent,
}) => {
  const isFaderDragging = useSignalFaderDragging();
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

  const tabs = useMemo<UnderlineTabItem<EventsSubTab>[]>(
    () => [
      { key: 'upcoming', label: 'VOY', count: interestedEvents.length },
      { key: 'past', label: 'FUI', count: attendedEvents.length },
      { key: 'archive', label: 'HEMEROTECA' },
    ],
    [interestedEvents.length, attendedEvents.length]
  );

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
        onToggleArtistStatus={onToggleArtistStatus}
        onToggleIntent={onToggleEventIntent}
      />
    ),
    [
      homeCity,
      onOpenEvent,
      onOpenArtist,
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
            style={({ pressed }) => [
              styles.archiveSeriesHeader,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            <View style={styles.archiveHeaderCol}>
              <View style={styles.archiveNameRow}>
                <Text style={styles.archiveSeriesName} numberOfLines={1}>
                  {series.name}
                </Text>
                {attendedInSeries > 0 && (
                  <Text style={styles.archiveAttendedCount}>
                    ✓ {attendedInSeries}
                  </Text>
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
                      styles.archiveYearBtn,
                      attended && styles.archiveYearBtnAttended,
                      pressed && profileSharedStyles.pressed,
                    ]}
                  >
                    {attended && (
                      <Ionicons
                        name="checkmark"
                        size={12}
                        color={COLORS.onAccent}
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
                    <Text
                      style={[
                        styles.archiveYearCount,
                        attended && styles.archiveYearCountAttended,
                      ]}
                    >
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
              ? 'evento descartado'
              : 'eventos descartados'}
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
                <Text style={styles.restoreBtnText}>RECUPERAR</Text>
              </Pressable>
            </View>
          ))}
      </View>
    ) : undefined;

  return (
    <View style={styles.container}>
      {/* Sub-tabs fijos con UnderlineTabs: VOY / FUI / HEMEROTECA */}
      <UnderlineTabs tabs={tabs} activeKey={subTab} onChange={setSubTab} />

      {subTab === 'archive' && (
        <View style={styles.archiveSearchWrap}>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={14} color={COLORS.textMuted} />
            <TextInput
              value={archiveQuery}
              onChangeText={setArchiveQuery}
              placeholder="Buscar festival o ciudad en la hemeroteca..."
              placeholderTextColor={COLORS.textMuted}
              style={styles.searchInput}
              autoCorrect={false}
            />
            {archiveQuery.length > 0 && (
              <Pressable onPress={() => setArchiveQuery('')} hitSlop={8}>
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

      {/* Lista independiente para cada sub-tab */}
      {subTab === 'upcoming' && (
        <FlatList
          key="events-upcoming"
          style={styles.list}
          scrollEnabled={!isFaderDragging}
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
                Todavía no tienes próximos planes guardados. Marca VOY en el
                Radar para seguir tus conciertos y calibrar tu disposición a
                viajar.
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
          scrollEnabled={!isFaderDragging}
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
                Aún no has marcado eventos pasados como FUI. Abre la pestaña
                Hemeroteca para marcar ediciones de festivales a las que fuiste.
              </Text>
              <Pressable
                onPress={() => setSubTab('archive')}
                style={({ pressed }) => [
                  styles.emptyActionBtn,
                  pressed && profileSharedStyles.pressed,
                ]}
              >
                <Text style={styles.emptyActionBtnText}>
                  EXPLORAR HEMEROTECA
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
              Consulta carteles por año y marca FUI en tus ediciones para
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
    backgroundColor: COLORS.background,
  },
  archiveSearchWrap: {
    paddingHorizontal: SPACING.md,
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
  },
  archiveListContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 12,
  },
  archiveIntroText: {
    fontSize: 13.5,
    color: COLORS.textMuted,
    lineHeight: 19,
    marginBottom: 4,
  },
  emptyActionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    height: 36,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
  },
  emptyActionBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13,
    letterSpacing: 0.9,
    color: COLORS.onAccent,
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
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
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
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15.5,
    color: COLORS.textPrimary,
  },
  passedMeta: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  restoreBtn: {
    paddingHorizontal: 10,
    height: 28,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  restoreBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11.5,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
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
    paddingVertical: 11,
    gap: 8,
  },
  archiveHeaderCol: {
    flex: 1,
    gap: 2,
  },
  archiveNameRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  archiveSeriesName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17.5,
    lineHeight: 20,
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  archiveAttendedCount: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  archiveSeriesMeta: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  archiveYearsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 12,
    paddingBottom: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  archiveYearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    height: 30,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  archiveYearBtnAttended: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  archiveYearText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  archiveYearTextAttended: {
    color: COLORS.onAccent,
  },
  archiveYearCount: {
    fontSize: 10.5,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  archiveYearCountAttended: {
    color: COLORS.onAccent,
    opacity: 0.72,
  },
});
