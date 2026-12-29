import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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

export interface ProfileEventsTabProps {
  interestedEvents: ScoredEvent[];
  attendedEvents: ScoredEvent[];
  passedEvents: ScoredEvent[];
  festivalArchiveSeries: PastFestivalSeries[];
  eventsById: Record<string, Event>;
  homeCity: string;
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
  onOpenEvent,
  onOpenArtist,
  onOpenVenue,
  onToggleArtistStatus,
  onToggleEventIntent,
}) => {
  const [showPassedEvents, setShowPassedEvents] = useState(false);
  const [showAllAttended, setShowAllAttended] = useState(false);
  const [showFestivalArchive, setShowFestivalArchive] = useState(false);
  const [expandedArchiveFestId, setExpandedArchiveFestId] = useState<
    string | null
  >(null);

  return (
    <>
      {/* 1. Planes marcados (Me cuadra) */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <MaterialCommunityIcons
              name="horse-variant"
              size={18}
              color={COLORS.going}
            />
            <Text style={profileSharedStyles.sectionTitle}>
              Planes marcados ({interestedEvents.length})
            </Text>
          </View>
        </View>

        {interestedEvents.length === 0 ? (
          <View style={profileSharedStyles.emptyCard}>
            <Text style={profileSharedStyles.emptyCardText}>
              Todavía no has marcado ningún concierto o festival. Pulsa "Me
              cuadra" en el Radar para guardar tus planes aquí y calibrar tu
              disposición a viajar.
            </Text>
          </View>
        ) : (
          interestedEvents.map((item) => (
            <EventCard
              key={item.event.id}
              scored={item}
              homeCity={homeCity}
              onPressEvent={onOpenEvent}
              onPressArtist={onOpenArtist}
              onPressVenue={onOpenVenue}
              onToggleArtistStatus={onToggleArtistStatus}
              onToggleIntent={onToggleEventIntent}
            />
          ))
        )}

        {passedEvents.length > 0 && (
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
        )}
      </View>

      {/* 2. Historial · Eventos a los que he ido */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons
              name="checkmark-circle"
              size={17}
              color={COLORS.wouldGo}
            />
            <Text style={profileSharedStyles.sectionTitle}>
              Eventos a los que he ido ({attendedEvents.length})
            </Text>
          </View>
        </View>

        {attendedEvents.length === 0 ? (
          <View style={profileSharedStyles.emptyCard}>
            <Text style={profileSharedStyles.emptyCardText}>
              Aún no has marcado ediciones pasadas como "Fui". Abre el Archivo
              de festivales de abajo para marcar los carteles a los que has
              asistido.
            </Text>
          </View>
        ) : (
          <>
            {(showAllAttended
              ? attendedEvents
              : attendedEvents.slice(0, 4)
            ).map((item) => (
              <EventCard
                key={item.event.id}
                scored={item}
                homeCity={homeCity}
                onPressEvent={onOpenEvent}
                onPressArtist={onOpenArtist}
                onPressVenue={onOpenVenue}
                onToggleArtistStatus={onToggleArtistStatus}
                onToggleIntent={onToggleEventIntent}
              />
            ))}

            {attendedEvents.length > 4 && (
              <Pressable
                onPress={() => setShowAllAttended((prev) => !prev)}
                style={({ pressed }) => [
                  styles.passedToggle,
                  styles.passedBox,
                  pressed && profileSharedStyles.pressed,
                ]}
              >
                <Text style={styles.passedToggleText}>
                  {showAllAttended
                    ? 'Mostrar menos'
                    : `Ver los ${attendedEvents.length} eventos asistidos`}
                </Text>
                <Ionicons
                  name={showAllAttended ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={COLORS.textMuted}
                />
              </Pressable>
            )}
          </>
        )}
      </View>

      {/* 3. Hemeroteca / Archivo de Festivales */}
      <View style={profileSharedStyles.section}>
        <Pressable
          onPress={() => setShowFestivalArchive((prev) => !prev)}
          style={styles.archiveHeaderCard}
        >
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons name="albums" size={17} color={COLORS.accent} />
            <View style={styles.archiveHeaderCol}>
              <Text style={profileSharedStyles.sectionTitle}>
                Archivo de festivales ({festivalArchiveSeries.length})
              </Text>
              <Text style={styles.archiveSubtitle}>
                Consulta carteles por año y marca "Fui" en tus ediciones
              </Text>
            </View>
          </View>
          <Ionicons
            name={showFestivalArchive ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={COLORS.textMuted}
          />
        </Pressable>

        {showFestivalArchive && (
          <View style={styles.archiveList}>
            {festivalArchiveSeries.map((series) => {
              const isOpen = expandedArchiveFestId === series.id;
              const years = series.editions.map((e) => e.year);
              const minY = Math.min(...years);
              const maxY = Math.max(...years);
              return (
                <View key={series.id} style={styles.archiveSeriesCard}>
                  <Pressable
                    onPress={() =>
                      setExpandedArchiveFestId(isOpen ? null : series.id)
                    }
                    style={styles.archiveSeriesHeader}
                  >
                    <View style={styles.archiveHeaderCol}>
                      <Text style={styles.archiveSeriesName}>{series.name}</Text>
                      <Text style={styles.archiveSeriesMeta}>
                        {series.city} · {series.editions.length} ediciones (
                        {minY}–{maxY})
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
            })}
          </View>
        )}
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  passedBox: {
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
  archiveHeaderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  archiveHeaderCol: {
    flex: 1,
    gap: 2,
  },
  archiveSubtitle: {
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
  archiveList: {
    gap: 8,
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
  archiveSeriesName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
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
    paddingTop: 4,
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
