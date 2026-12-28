import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ToggleableArtistStatus } from '../components/ArtistQuickActions';
import { EventCard } from '../components/EventCard';
import { MonthHeatmapCalendar } from '../components/MonthHeatmapCalendar';
import type { RootStackParamList } from '../navigation/AppNavigator';
import {
  TOP_TAB_BAR_HEIGHT,
  useTabBarVisibility,
} from '../navigation/TabBarVisibilityContext';
import { heatIntensityToColor, normalizeHeatIntensity } from '../scoring';
import { useAppState } from '../state/AppStateContext';
import {
  filterDaySectionsByDistance,
  selectRadarByDay,
} from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { EventIntent, RadarDayEventItem, RadarDaySection } from '../types';
import {
  formatCompactDayHeader,
  formatDayHeader,
  getTodayDateKey,
} from '../utils/format';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

interface DistanceOption {
  id: string;
  label: string;
  /** Exclusive lower bound for Option B ring coloring */
  minExclusiveKm: number;
  /** Inclusive upper bound for both filtering and Option B ring coloring (null = infinity) */
  maxKm: number | null;
  accessibilityLabel: string;
}

const DISTANCE_OPTIONS: DistanceOption[] = [
  {
    id: '20',
    label: '20',
    minExclusiveKm: -1,
    maxKm: 20,
    accessibilityLabel: 'Hasta 20 kilómetros',
  },
  {
    id: '60',
    label: '60',
    minExclusiveKm: 20,
    maxKm: 60,
    accessibilityLabel: 'Hasta 60 kilómetros',
  },
  {
    id: '120',
    label: '120',
    minExclusiveKm: 60,
    maxKm: 120,
    accessibilityLabel: 'Hasta 120 kilómetros',
  },
  {
    id: 'all',
    label: '∞',
    minExclusiveKm: 120,
    maxKm: null,
    accessibilityLabel: 'Sin límite de distancia',
  },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return COLORS.surface;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return COLORS.surface;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function computeHeatScoreFromEvents(events: RadarDayEventItem[]): number {
  if (events.length === 0) return 0;
  const maxScore = events[0].score;
  const extraGoodEvents = events
    .slice(1)
    .filter((item) => item.score >= 40).length;
  return maxScore + Math.min(8, extraGoodEvents * 4);
}

function findTightestRadiusForDistance(distanceKm: number): number | null {
  for (const opt of DISTANCE_OPTIONS) {
    if (opt.maxKm !== null && distanceKm <= opt.maxKm) {
      return opt.maxKm;
    }
  }
  return null;
}

function createEmptySection(dateKey: string): RadarDaySection {
  return {
    dateKey,
    events: [],
    maxScore: 0,
    heatScore: 0,
    heatIntensity: 0,
    heatColor: heatIntensityToColor(0, false),
  };
}

interface DayPageProps {
  section: RadarDaySection;
  width: number;
  listTopPadding: number;
  homeCity: string;
  maxDistanceKm: number | null;
  unfilteredCount: number;
  hasAnyActiveSections: boolean;
  nextActiveDay: string | null;
  todayKey: string;
  onScrollForTabBar: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onPressEvent: (eventId: string, forDay?: string) => void;
  onPressArtist: (artistId: string) => void;
  onPressVenue: (venueId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
  onToggleIntent: (eventId: string, intent: EventIntent) => void;
  onClearDistance: () => void;
  onSelectDate: (dateKey: string) => void;
  onOpenTuner: () => void;
}

const DayPage = React.memo<DayPageProps>(
  ({
    section,
    width,
    listTopPadding,
    homeCity,
    maxDistanceKm,
    unfilteredCount,
    hasAnyActiveSections,
    nextActiveDay,
    todayKey,
    onScrollForTabBar,
    onPressEvent,
    onPressArtist,
    onPressVenue,
    onToggleArtistStatus,
    onToggleIntent,
    onClearDistance,
    onSelectDate,
    onOpenTuner,
  }) => {
    const hasDistantEvents = maxDistanceKm !== null && unfilteredCount > 0;

    const keyExtractor = useCallback(
      (ev: RadarDayEventItem) => `${ev.dateKey}::${ev.event.id}`,
      []
    );

    const renderEventCard = useCallback(
      ({ item: scored }: { item: RadarDayEventItem }) => (
        <EventCard
          scored={scored}
          homeCity={homeCity}
          onPressEvent={onPressEvent}
          onPressArtist={onPressArtist}
          onPressVenue={onPressVenue}
          onToggleArtistStatus={onToggleArtistStatus}
          onToggleIntent={onToggleIntent}
        />
      ),
      [
        homeCity,
        onPressEvent,
        onPressArtist,
        onPressVenue,
        onToggleArtistStatus,
        onToggleIntent,
      ]
    );

    const listContentStyle = useMemo(
      () => [styles.listContent, { paddingTop: listTopPadding }],
      [listTopPadding]
    );

    const pageContainerStyle = useMemo(
      () => [styles.pageContainer, { width }],
      [width]
    );

    const emptyComponent = useMemo(() => {
      if (section.events.length > 0) return undefined;
      return (
        <View style={styles.emptyBox}>
          <Ionicons
            name="calendar-clear-outline"
            size={34}
            color={COLORS.textSubtle}
          />
          <Text style={styles.emptyTitle}>
            {maxDistanceKm !== null
              ? `Sin planes a ≤ ${maxDistanceKm} km este día`
              : !hasAnyActiveSections
              ? 'Sin conciertos activos'
              : 'Sin planes este día'}
          </Text>
          <Text style={styles.emptySubtitle}>
            {hasDistantEvents
              ? `Hay ${unfilteredCount} ${
                  unfilteredCount === 1
                    ? 'evento más lejos'
                    : 'eventos más lejos'
                } en esta fecha. Amplía el radio abajo o desliza a otro día.`
              : !hasAnyActiveSections
              ? 'Afina tu perfil con la IA o amplía la distancia para ver más conciertos y festivales.'
              : 'Desliza izquierda/derecha para cambiar de día o abre el calendario abajo.'}
          </Text>
          <View style={styles.emptyActions}>
            {hasDistantEvents && (
              <Pressable
                onPress={onClearDistance}
                style={styles.secondaryActionBtn}
              >
                <Text style={styles.secondaryActionText}>Ver todo (∞)</Text>
              </Pressable>
            )}
            {nextActiveDay && (
              <Pressable
                onPress={() => onSelectDate(nextActiveDay)}
                style={styles.primaryActionBtn}
              >
                <Text style={styles.primaryActionText}>
                  Ir a {formatDayHeader(nextActiveDay, todayKey)}
                </Text>
              </Pressable>
            )}
            {!hasAnyActiveSections && !hasDistantEvents && (
              <Pressable
                onPress={onOpenTuner}
                style={styles.primaryActionBtn}
              >
                <Ionicons name="sparkles" size={14} color="#FFFFFF" />
                <Text style={styles.primaryActionText}>Afinar perfil</Text>
              </Pressable>
            )}
          </View>
        </View>
      );
    }, [
      section.events.length,
      maxDistanceKm,
      hasAnyActiveSections,
      hasDistantEvents,
      unfilteredCount,
      nextActiveDay,
      todayKey,
      onClearDistance,
      onSelectDate,
      onOpenTuner,
    ]);

    return (
      <View style={pageContainerStyle}>
        <FlatList
          data={section.events}
          keyExtractor={keyExtractor}
          nestedScrollEnabled
          removeClippedSubviews
          initialNumToRender={6}
          maxToRenderPerBatch={4}
          windowSize={5}
          updateCellsBatchingPeriod={60}
          contentContainerStyle={listContentStyle}
          onScroll={onScrollForTabBar}
          scrollEventThrottle={64}
          renderItem={renderEventCard}
          ListEmptyComponent={emptyComponent}
        />
      </View>
    );
  }
);

export const RadarScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { state, toggleArtistStatus, toggleEventIntent, openTuner } =
    useAppState();
  const { onScrollForTabBar, showTabBar } = useTabBarVisibility();

  const pagerRef = useRef<FlatList<RadarDaySection> | null>(null);
  const selectedDateRef = useRef<string | null>(null);
  const pendingScrollDateRef = useRef<string | null>(null);
  const isUserSwipingRef = useRef(false);
  const maxDistanceKmRef = useRef<number | null>(null);
  const screenWidthRef = useRef(screenWidth);
  const pageIndexByDateRef = useRef<Map<string, number>>(new Map());
  const unfilteredByDateKeyRef = useRef<Map<string, RadarDaySection>>(new Map());

  const todayKey = useMemo(() => getTodayDateKey(), []);

  const [maxDistanceKm, setMaxDistanceKm] = useState<number | null>(null);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);

  selectedDateRef.current = selectedDateKey;
  maxDistanceKmRef.current = maxDistanceKm;
  screenWidthRef.current = screenWidth;

  // Defer expensive full-catalog re-scoring while TunerModal covers the screen
  // so rapid voting / typing in the modal doesn't burn CPU on the hidden Radar behind it.
  const cachedUnfilteredSectionsRef = useRef<RadarDaySection[] | null>(null);
  const unfilteredDaySections = useMemo(() => {
    if (state.tunerModalVisible && cachedUnfilteredSectionsRef.current) {
      return cachedUnfilteredSectionsRef.current;
    }
    const next = selectRadarByDay(
      {
        artistsById: state.artistsById,
        venuesById: state.venuesById,
        eventsById: state.eventsById,
        homeLocation: state.homeLocation,
        scoringWeights: state.scoringWeights,
        dislikedStyles: state.onboardingProfile.dislikedStyles,
      },
      {
        filter: 'all',
        maxDistanceKm: null,
        fromDateKey: todayKey,
        includeDistantNoise: true,
      }
    );
    cachedUnfilteredSectionsRef.current = next;
    return next;
  }, [
    state.tunerModalVisible,
    state.artistsById,
    state.venuesById,
    state.eventsById,
    state.homeLocation,
    state.scoringWeights,
    state.onboardingProfile.dislikedStyles,
    todayKey,
  ]);

  // Filtered sections derived directly from already-scored unfiltered sections (O(E), <1ms on radius tap)
  const filteredDaySections = useMemo(
    () =>
      filterDaySectionsByDistance(
        unfilteredDaySections,
        maxDistanceKm,
        state.scoringWeights
      ),
    [unfilteredDaySections, maxDistanceKm, state.scoringWeights]
  );

  const activeSections = useMemo(() => {
    const upcoming = filteredDaySections.filter(
      (section) => section.dateKey >= todayKey
    );
    return upcoming.length > 0 ? upcoming : filteredDaySections;
  }, [filteredDaySections, todayKey]);

  const unfilteredByDateKey = useMemo(
    () => new Map(unfilteredDaySections.map((s) => [s.dateKey, s])),
    [unfilteredDaySections]
  );
  unfilteredByDateKeyRef.current = unfilteredByDateKey;

  // Horizontal pager pages: all active days for the chosen radius, plus the currently selected
  // date inserted chronologically if it temporarily has 0 events at that radius.
  const pages = useMemo<RadarDaySection[]>(() => {
    if (activeSections.length === 0) {
      return [createEmptySection(selectedDateKey ?? todayKey)];
    }
    if (
      !selectedDateKey ||
      activeSections.some((s) => s.dateKey === selectedDateKey)
    ) {
      return activeSections;
    }
    const merged = [...activeSections, createEmptySection(selectedDateKey)];
    merged.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    return merged;
  }, [activeSections, selectedDateKey, todayKey]);

  const pageIndexByDate = useMemo(
    () => new Map(pages.map((p, idx) => [p.dateKey, idx])),
    [pages]
  );
  pageIndexByDateRef.current = pageIndexByDate;

  useFocusEffect(
    useCallback(() => {
      showTabBar();
    }, [showTabBar])
  );

  // Initialize selectedDateKey once data hydrates
  useEffect(() => {
    if (selectedDateKey !== null || activeSections.length === 0) return;
    setSelectedDateKey(activeSections[0].dateKey);
  }, [activeSections, selectedDateKey]);

  // Only scroll pager programmatically when pages change (e.g. radius filter/rotation) or user picks from calendar,
  // NEVER while user is actively swiping horizontally.
  // Uses `scrollToOffset` + `requestAnimationFrame` + `onContentSizeChange` so changing radius
  // (which shifts the selected date's page index inside the horizontal FlatList) never leaves
  // the viewport stuck at the old pixel offset showing a different day.
  const scrollToDateIndex = useCallback(
    (dateKey: string) => {
      const idx = pageIndexByDateRef.current.get(dateKey);
      const width = screenWidthRef.current;
      if (idx === undefined || width <= 0) return;
      pagerRef.current?.scrollToOffset({
        offset: idx * width,
        animated: false,
      });
    },
    []
  );

  useEffect(() => {
    if (isUserSwipingRef.current || !selectedDateKey) return;
    pendingScrollDateRef.current = selectedDateKey;
    scrollToDateIndex(selectedDateKey);
    const rafId = requestAnimationFrame(() => {
      if (!isUserSwipingRef.current && pendingScrollDateRef.current === selectedDateKey) {
        scrollToDateIndex(selectedDateKey);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [pages, screenWidth, selectedDateKey, scrollToDateIndex]);

  const handlePagerContentSizeChange = useCallback(
    (contentWidth: number) => {
      const targetDate = pendingScrollDateRef.current;
      if (!targetDate || isUserSwipingRef.current) return;
      const idx = pageIndexByDateRef.current.get(targetDate);
      const width = screenWidthRef.current;
      if (idx === undefined || width <= 0) return;
      if (contentWidth >= (idx + 1) * width - 1) {
        pagerRef.current?.scrollToOffset({
          offset: idx * width,
          animated: false,
        });
        pendingScrollDateRef.current = null;
      }
    },
    []
  );

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number }) => {
      const width = screenWidthRef.current;
      if (width <= 0) return;
      pagerRef.current?.scrollToOffset({
        offset: info.index * width,
        animated: false,
      });
    },
    []
  );

  const unfilteredSelectedDayEvents = useMemo(() => {
    if (!selectedDateKey) return [];
    return unfilteredByDateKey.get(selectedDateKey)?.events ?? [];
  }, [unfilteredByDateKey, selectedDateKey]);

  // Option B: color each distance pill strictly by the events in its ring (what that tier adds)
  const distanceOptionColors = useMemo(() => {
    return DISTANCE_OPTIONS.map((opt) => {
      const ringEvents = unfilteredSelectedDayEvents.filter((item) => {
        if (item.distanceKm <= opt.minExclusiveKm) return false;
        if (opt.maxKm !== null && item.distanceKm > opt.maxKm) return false;
        return true;
      });
      if (ringEvents.length === 0) {
        return { hasEvents: false, color: null as string | null };
      }
      const heatScore = computeHeatScoreFromEvents(ringEvents);
      const intensity = normalizeHeatIntensity(heatScore, state.scoringWeights);
      const color = heatIntensityToColor(intensity, true);
      return { hasEvents: true, color };
    });
  }, [unfilteredSelectedDayEvents, state.scoringWeights]);

  const interestedDateKeys = useMemo(() => {
    const set = new Set<string>();
    for (const section of unfilteredDaySections) {
      if (section.events.some((item) => item.event.intent === 'interested')) {
        set.add(section.dateKey);
      }
    }
    return set;
  }, [unfilteredDaySections]);

  const selectDate = useCallback(
    (dateKey: string, fromCalendar = false) => {
      if (dateKey < todayKey) return;
      isUserSwipingRef.current = false;
      setSelectedDateKey(dateKey);
      setCalendarOpen(false);
      showTabBar();

      // When picking a day from the unfiltered month sheet, auto-expand distance only if needed
      const currentMaxDist = maxDistanceKmRef.current;
      if (fromCalendar && currentMaxDist !== null) {
        const dayEventsAll =
          unfilteredByDateKeyRef.current.get(dateKey)?.events ?? [];
        const hasWithinCurrent = dayEventsAll.some(
          (item) => item.distanceKm <= currentMaxDist
        );
        if (!hasWithinCurrent && dayEventsAll.length > 0) {
          const minDistanceInDay = Math.min(
            ...dayEventsAll.map((item) => item.distanceKm)
          );
          setMaxDistanceKm(findTightestRadiusForDistance(minDistanceInDay));
        }
      }
    },
    [showTabBar, todayKey]
  );

  // Instant date sync as soon as horizontal swipe crosses midpoint (no waiting for momentum settle!)
  const syncDateFromOffsetX = useCallback(
    (offsetX: number) => {
      if (screenWidth <= 0 || pages.length === 0) return;
      const nextIndex = Math.max(
        0,
        Math.min(pages.length - 1, Math.round(offsetX / screenWidth))
      );
      const nextDateKey = pages[nextIndex]?.dateKey;
      if (nextDateKey && nextDateKey !== selectedDateRef.current) {
        selectedDateRef.current = nextDateKey;
        setSelectedDateKey(nextDateKey);
        showTabBar();
      }
    },
    [pages, screenWidth, showTabBar]
  );

  const handlePagerScrollBeginDrag = useCallback(() => {
    pendingScrollDateRef.current = null;
    isUserSwipingRef.current = true;
  }, []);

  const handlePagerScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!isUserSwipingRef.current) return;
      syncDateFromOffsetX(e.nativeEvent.contentOffset.x);
    },
    [syncDateFromOffsetX]
  );

  const handlePagerScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      syncDateFromOffsetX(e.nativeEvent.contentOffset.x);
      isUserSwipingRef.current = false;
    },
    [syncDateFromOffsetX]
  );

  const handleOpenEvent = useCallback(
    (eventId: string, forDay?: string) => {
      navigation.navigate('EventDetail', { eventId, forDay });
    },
    [navigation]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      navigation.navigate('ArtistDetail', { artistId });
    },
    [navigation]
  );

  const handleOpenVenue = useCallback(
    (venueId: string) => {
      navigation.navigate('VenueDetail', { venueId });
    },
    [navigation]
  );

  const handleClearDistance = useCallback(() => {
    isUserSwipingRef.current = false;
    setMaxDistanceKm(null);
  }, []);

  const handleCloseCalendar = useCallback(() => {
    setCalendarOpen(false);
  }, []);

  const handleSelectDayFromCalendar = useCallback(
    (dateKey: string) => {
      selectDate(dateKey, true);
    },
    [selectDate]
  );

  const dateLabel = selectedDateKey
    ? formatCompactDayHeader(selectedDateKey, todayKey)
    : 'Sin fechas';
  const showTodayBtn = Boolean(selectedDateKey && selectedDateKey !== todayKey);

  const handleGoToToday = useCallback(() => {
    selectDate(todayKey, false);
  }, [selectDate, todayKey]);

  const listTopPadding = insets.top + TOP_TAB_BAR_HEIGHT + SPACING.sm;

  const renderDayPage = useCallback(
    ({ item: section }: { item: RadarDaySection }) => {
      const isEmpty = section.events.length === 0;
      const unfilteredCount = isEmpty
        ? unfilteredByDateKey.get(section.dateKey)?.events.length ?? 0
        : section.events.length;
      const nextActiveDay = isEmpty
        ? activeSections.find((s) => s.dateKey > section.dateKey)?.dateKey ??
          activeSections.find((s) => s.dateKey < section.dateKey)?.dateKey ??
          null
        : null;

      return (
        <DayPage
          section={section}
          width={screenWidth}
          listTopPadding={listTopPadding}
          homeCity={state.homeLocation.city}
          maxDistanceKm={isEmpty ? maxDistanceKm : null}
          unfilteredCount={unfilteredCount}
          hasAnyActiveSections={isEmpty ? activeSections.length > 0 : true}
          nextActiveDay={nextActiveDay}
          todayKey={todayKey}
          onScrollForTabBar={onScrollForTabBar}
          onPressEvent={handleOpenEvent}
          onPressArtist={handleOpenArtist}
          onPressVenue={handleOpenVenue}
          onToggleArtistStatus={toggleArtistStatus}
          onToggleIntent={toggleEventIntent}
          onClearDistance={handleClearDistance}
          onSelectDate={selectDate}
          onOpenTuner={openTuner}
        />
      );
    },
    [
      screenWidth,
      listTopPadding,
      state.homeLocation.city,
      maxDistanceKm,
      unfilteredByDateKey,
      activeSections,
      todayKey,
      onScrollForTabBar,
      handleOpenEvent,
      handleOpenArtist,
      handleOpenVenue,
      toggleArtistStatus,
      toggleEventIntent,
      handleClearDistance,
      selectDate,
      openTuner,
    ]
  );

  return (
    <View style={styles.root}>
      {/* Pager horizontal nativo por días con actualización instantánea al cruzar la mitad */}
      <View style={styles.contentWrap}>
        <FlatList
          ref={pagerRef}
          data={pages}
          keyExtractor={(item) => item.dateKey}
          horizontal
          pagingEnabled
          directionalLockEnabled
          showsHorizontalScrollIndicator={false}
          getItemLayout={(_, index) => ({
            length: screenWidth,
            offset: screenWidth * index,
            index,
          })}
          onScrollBeginDrag={handlePagerScrollBeginDrag}
          onScroll={handlePagerScroll}
          onMomentumScrollEnd={handlePagerScrollEnd}
          onContentSizeChange={handlePagerContentSizeChange}
          onScrollToIndexFailed={handleScrollToIndexFailed}
          scrollEventThrottle={32}
          renderItem={renderDayPage}
          removeClippedSubviews
          windowSize={3}
          initialNumToRender={1}
          maxToRenderPerBatch={1}
        />
      </View>

      {/* Barra inferior ultra-limpia: [📅 Vie 22 Ene ▴] [Hoy?] + [20][60][120][∞] */}
      <View
        style={[
          styles.bottomBar,
          { paddingBottom: Math.max(insets.bottom, 8) },
        ]}
      >
        <View style={styles.dateControls}>
          <Pressable
            onPress={() => {
              setCalendarOpen(true);
              showTabBar();
            }}
            style={({ pressed }) => [
              styles.datePillBtn,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Abrir calendario mensual"
          >
            <Ionicons name="calendar-outline" size={13} color={COLORS.accent} />
            <Text style={styles.datePillText} numberOfLines={1}>
              {dateLabel}
            </Text>
            <Ionicons name="chevron-up" size={11} color={COLORS.textMuted} />
          </Pressable>

          {showTodayBtn && (
            <Pressable
              onPress={handleGoToToday}
              hitSlop={6}
              style={({ pressed }) => [
                styles.todayBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Volver a hoy"
            >
              <Text style={styles.todayBtnText} numberOfLines={1}>
                Hoy
              </Text>
            </Pressable>
          )}
        </View>

        {/* Subfiltro de distancia coloreado por anillo (Opción B) */}
        <View style={styles.distanceGroup}>
          {DISTANCE_OPTIONS.map((opt, idx) => {
            const active = maxDistanceKm === opt.maxKm;
            const meta = distanceOptionColors[idx];
            const pillColor = meta?.color;

            return (
              <Pressable
                key={opt.id}
                onPress={() => {
                  isUserSwipingRef.current = false;
                  setMaxDistanceKm(opt.maxKm);
                }}
                style={({ pressed }) => [
                  styles.distanceBtn,
                  pillColor
                    ? active
                      ? {
                          backgroundColor: pillColor,
                          borderColor: '#FFFFFF',
                        }
                      : {
                          backgroundColor: hexToRgba(pillColor, 0.16),
                          borderColor: hexToRgba(pillColor, 0.72),
                        }
                    : active
                    ? styles.distanceBtnActiveEmpty
                    : styles.distanceBtnEmpty,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={opt.accessibilityLabel}
              >
                <Text
                  style={[
                    styles.distanceText,
                    !meta?.hasEvents && !active && styles.distanceTextMuted,
                    active && styles.distanceTextActive,
                  ]}
                  numberOfLines={1}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Bottom sheet de calendario vertical (apertura instantánea sin animación pesada) */}
      <Modal
        visible={calendarOpen}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={handleCloseCalendar}
      >
        <View style={styles.calendarModalOverlay}>
          <Pressable
            style={styles.backdrop}
            onPress={handleCloseCalendar}
            accessibilityLabel="Cerrar calendario"
          />
          {calendarOpen && (
            <MonthHeatmapCalendar
              daySections={unfilteredDaySections}
              selectedDateKey={selectedDateKey}
              todayKey={todayKey}
              interestedDateKeys={interestedDateKeys}
              scoringWeights={state.scoringWeights}
              onSelectDay={handleSelectDayFromCalendar}
              onClose={handleCloseCalendar}
            />
          )}
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  contentWrap: {
    flex: 1,
  },
  pageContainer: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.lg,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.surface,
    gap: SPACING.sm,
  },
  dateControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  /** Fixed width so the date pill stays rock-solid across "Hoy", "Mañana", and "Mié 28 Dic" */
  datePillBtn: {
    width: 122,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 9,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  datePillText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  todayBtn: {
    height: 32,
    paddingHorizontal: 9,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  distanceGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  distanceBtn: {
    minWidth: 35,
    height: 32,
    paddingHorizontal: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  distanceBtnEmpty: {
    backgroundColor: COLORS.bg,
    borderColor: COLORS.border,
  },
  distanceBtnActiveEmpty: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: '#FFFFFF',
  },
  distanceText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  distanceTextMuted: {
    color: COLORS.textSubtle,
  },
  distanceTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  calendarModalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 56,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 16,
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
  emptyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
  },
  primaryActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryActionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  secondaryActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  pressed: {
    opacity: 0.72,
  },
});
