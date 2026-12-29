import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Modal,
  Platform,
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
import {
  DISTANCE_RING_OPTIONS,
  DistanceRadarButton,
  DistanceRadarPopover,
  type DistanceRingMeta,
} from '../components/DistanceRadarWidget';
import { EventCard } from '../components/EventCard';
import { MonthHeatmapCalendar } from '../components/MonthHeatmapCalendar';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { heatIntensityToColor, normalizeHeatIntensity } from '../scoring';
import {
  useAppActions,
  useAppReady,
  useScoringSelectorInput,
  useShowRadarTour,
} from '../state/AppStateContext';
import {
  filterDaySectionsByDistance,
  selectRadarByDay,
} from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { EventIntent, RadarDayEventItem, RadarDaySection } from '../types';
import { triggerInteractionFeedback } from '../utils/feedback';
import {
  formatCompactDayHeader,
  formatDayHeader,
  getTodayDateKey,
} from '../utils/format';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

const FLOATING_DOCK_HEIGHT = 60;

function computeHeatScoreFromEvents(events: RadarDayEventItem[]): number {
  if (events.length === 0) return 0;
  const maxScore = events[0].score;
  const extraGoodEvents = events
    .slice(1)
    .filter((item) => item.score >= 40).length;
  return maxScore + Math.min(8, extraGoodEvents * 4);
}

function findTightestRadiusForDistance(distanceKm: number): number | null {
  for (const opt of DISTANCE_RING_OPTIONS) {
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
  listBottomPadding: number;
  homeCity: string;
  maxDistanceKm: number | null;
  unfilteredCount: number;
  hasAnyActiveSections: boolean;
  nextActiveDay: string | null;
  todayKey: string;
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
    listBottomPadding,
    homeCity,
    maxDistanceKm,
    unfilteredCount,
    hasAnyActiveSections,
    nextActiveDay,
    todayKey,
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
      () => [
        styles.listContent,
        { paddingTop: listTopPadding, paddingBottom: listBottomPadding },
      ],
      [listTopPadding, listBottomPadding]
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
                } en esta fecha. Amplía el radar abajo o desliza a otro día.`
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
  const {
    toggleArtistStatus,
    toggleEventIntent,
    openTuner,
    markRadarTourSeen,
  } = useAppActions();
  const ready = useAppReady();
  const selectorInput = useScoringSelectorInput({ pauseWhileTunerOpen: true });
  // Defer full multi-day Radar re-scoring so button taps inside EventCard paint immediately on frame 0
  const deferredSelectorInput = useDeferredValue(selectorInput);
  const showRadarTour = useShowRadarTour();

  const [tourMounted, setTourMounted] = useState(false);
  const tourAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!showRadarTour) {
      setTourMounted(false);
      tourAnim.setValue(0);
      return;
    }
    // Wait for TunerModal's native slide-down dismissal to complete so the tour fades in cleanly
    const timer = setTimeout(() => {
      setTourMounted(true);
      tourAnim.setValue(0);
      Animated.timing(tourAnim, {
        toValue: 1,
        duration: 240,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }, 380);
    return () => clearTimeout(timer);
  }, [showRadarTour, tourAnim]);

  const pagerRef = useRef<FlatList<RadarDaySection> | null>(null);
  const selectedDateRef = useRef<string | null>(null);
  const pendingScrollDateRef = useRef<string | null>(null);
  const lastScrolledTargetRef = useRef<{ index: number; width: number } | null>(
    null
  );
  const isUserSwipingRef = useRef(false);
  const maxDistanceKmRef = useRef<number | null>(null);
  const screenWidthRef = useRef(screenWidth);
  const pageIndexByDateRef = useRef<Map<string, number>>(new Map());
  const unfilteredByDateKeyRef = useRef<Map<string, RadarDaySection>>(new Map());

  const todayKey = useMemo(() => getTodayDateKey(), []);
  const todayDayNumber = useMemo(
    () => String(Number.parseInt(todayKey.slice(8, 10), 10) || ''),
    [todayKey]
  );

  const [maxDistanceKm, setMaxDistanceKm] = useState<number | null>(null);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [distanceMenuOpen, setDistanceMenuOpen] = useState(false);
  const [tourStep, setTourStep] = useState<0 | 1 | 2>(0);

  selectedDateRef.current = selectedDateKey;
  maxDistanceKmRef.current = maxDistanceKm;
  screenWidthRef.current = screenWidth;

  // `selectorInput` stays frozen while TunerModal covers the screen (0 background re-renders per tap).
  // Skip scoring while initial catalog hydration runs so frame 0 paints the floating dock immediately.
  const unfilteredDaySections = useMemo(() => {
    if (!ready) return [];
    return selectRadarByDay(deferredSelectorInput, {
      filter: 'all',
      maxDistanceKm: null,
      fromDateKey: todayKey,
      includeDistantNoise: true,
    });
  }, [ready, deferredSelectorInput, todayKey]);

  // Filtered sections derived directly from already-scored unfiltered sections (O(E), <1ms on radius tap)
  const filteredDaySections = useMemo(
    () =>
      filterDaySectionsByDistance(
        unfilteredDaySections,
        maxDistanceKm,
        deferredSelectorInput.scoringWeights
      ),
    [unfilteredDaySections, maxDistanceKm, deferredSelectorInput.scoringWeights]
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

  // Initialize selectedDateKey once data hydrates
  useEffect(() => {
    if (selectedDateKey !== null || activeSections.length === 0) return;
    setSelectedDateKey(activeSections[0].dateKey);
  }, [activeSections, selectedDateKey]);

  // Only scroll pager programmatically when pages change (e.g. radius filter/rotation) or user picks from calendar,
  // NEVER while user is actively swiping horizontally.
  const scrollToDateIndex = useCallback((dateKey: string) => {
    const idx = pageIndexByDateRef.current.get(dateKey);
    const width = screenWidthRef.current;
    if (idx === undefined || width <= 0) return;
    pagerRef.current?.scrollToOffset({
      offset: idx * width,
      animated: false,
    });
  }, []);

  useEffect(() => {
    if (isUserSwipingRef.current || !selectedDateKey) return;
    const targetIdx = pageIndexByDateRef.current.get(selectedDateKey);
    if (targetIdx === undefined || screenWidth <= 0) return;
    // Skip redundant scrollToOffset calls when pages re-score without changing the active page index
    if (
      lastScrolledTargetRef.current &&
      lastScrolledTargetRef.current.index === targetIdx &&
      lastScrolledTargetRef.current.width === screenWidth
    ) {
      return;
    }
    lastScrolledTargetRef.current = { index: targetIdx, width: screenWidth };
    pendingScrollDateRef.current = selectedDateKey;
    scrollToDateIndex(selectedDateKey);
    const rafId = requestAnimationFrame(() => {
      if (
        !isUserSwipingRef.current &&
        pendingScrollDateRef.current === selectedDateKey
      ) {
        scrollToDateIndex(selectedDateKey);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [pages, screenWidth, selectedDateKey, scrollToDateIndex]);

  const handlePagerContentSizeChange = useCallback((contentWidth: number) => {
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
  }, []);

  const handleScrollToIndexFailed = useCallback((info: { index: number }) => {
    const width = screenWidthRef.current;
    if (width <= 0) return;
    pagerRef.current?.scrollToOffset({
      offset: info.index * width,
      animated: false,
    });
  }, []);

  const unfilteredSelectedDayEvents = useMemo(() => {
    if (!selectedDateKey) return [];
    return unfilteredByDateKey.get(selectedDateKey)?.events ?? [];
  }, [unfilteredByDateKey, selectedDateKey]);

  // Color each distance ring strictly by the events in its distance band for the selected day
  const distanceRings = useMemo<DistanceRingMeta[]>(() => {
    return DISTANCE_RING_OPTIONS.map((opt) => {
      const ringEvents = unfilteredSelectedDayEvents.filter((item) => {
        if (item.distanceKm <= opt.minExclusiveKm) return false;
        if (opt.maxKm !== null && item.distanceKm > opt.maxKm) return false;
        return true;
      });
      if (ringEvents.length === 0) {
        return { hasEvents: false, count: 0, color: null };
      }
      const heatScore = computeHeatScoreFromEvents(ringEvents);
      const intensity = normalizeHeatIntensity(
        heatScore,
        deferredSelectorInput.scoringWeights
      );
      const color = heatIntensityToColor(intensity, true);
      return { hasEvents: true, count: ringEvents.length, color };
    });
  }, [unfilteredSelectedDayEvents, deferredSelectorInput.scoringWeights]);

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
    [todayKey]
  );

  // Instant date sync as soon as horizontal swipe crosses midpoint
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
        lastScrolledTargetRef.current = { index: nextIndex, width: screenWidth };
        setSelectedDateKey(nextDateKey);
      }
    },
    [pages, screenWidth]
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

  const handleOpenSearch = useCallback(() => {
    navigation.navigate('Search');
  }, [navigation]);

  const handleOpenProfileSecret = useCallback(() => {
    triggerInteractionFeedback('like');
    navigation.navigate('Profile');
  }, [navigation]);

  const handleSelectDistance = useCallback((maxKm: number | null) => {
    isUserSwipingRef.current = false;
    setMaxDistanceKm(maxKm);
  }, []);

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
    : !ready
    ? formatCompactDayHeader(todayKey, todayKey)
    : 'Sin fechas';
  const showTodayBtn = Boolean(selectedDateKey && selectedDateKey !== todayKey);

  const handleGoToToday = useCallback(() => {
    selectDate(todayKey, false);
  }, [selectDate, todayKey]);

  const dockBottomInset = Math.max(insets.bottom, 12);
  const listTopPadding = insets.top + SPACING.sm;
  const listBottomPadding = dockBottomInset + FLOATING_DOCK_HEIGHT + 24;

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
          listBottomPadding={listBottomPadding}
          homeCity={selectorInput.homeLocation.city}
          maxDistanceKm={isEmpty ? maxDistanceKm : null}
          unfilteredCount={unfilteredCount}
          hasAnyActiveSections={isEmpty ? activeSections.length > 0 : true}
          nextActiveDay={nextActiveDay}
          todayKey={todayKey}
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
      listBottomPadding,
      selectorInput.homeLocation.city,
      maxDistanceKm,
      unfilteredByDateKey,
      activeSections,
      todayKey,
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
      {/* Pager horizontal nativo por días con 100% pantalla libre arriba */}
      <View style={styles.contentWrap}>
        {!ready ? (
          <View style={styles.loadingState}>
            <ActivityIndicator size="large" color={COLORS.accent} />
          </View>
        ) : (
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
        )}
      </View>

      {/* Dock inferior de dos islas flotantes: [ 📅 Fecha ▴  [día] | ◎ ]   [ 🔍 ] */}
      <View
        pointerEvents="box-none"
        style={[styles.floatingDockWrap, { bottom: dockBottomInset }]}
      >
        {/* Isla izquierda: Fecha destacada + micro icono Hoy + Radar concéntrico */}
        <View style={styles.mainIsland}>
          <Pressable
            onPress={() => setCalendarOpen(true)}
            style={({ pressed }) => [
              styles.dateTrigger,
              tourMounted && tourStep === 0 && styles.tourHighlightPill,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Fecha seleccionada ${dateLabel}. Abrir calendario mensual`}
          >
            <Ionicons
              name="calendar-outline"
              size={18}
              color={COLORS.accent}
            />
            <Text style={styles.dateLabel} numberOfLines={1}>
              {dateLabel}
            </Text>
            <Ionicons name="chevron-up" size={14} color={COLORS.textMuted} />
          </Pressable>

          {showTodayBtn && (
            <Pressable
              onPress={handleGoToToday}
              hitSlop={6}
              style={({ pressed }) => [
                styles.todayIconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Volver a hoy"
            >
              <View style={styles.todayMiniCal}>
                <View style={styles.todayMiniCalTop} />
                <Text style={styles.todayMiniCalDay} numberOfLines={1}>
                  {todayDayNumber}
                </Text>
              </View>
            </Pressable>
          )}

          <View style={styles.islandDivider} />

          <View
            style={
              tourMounted && tourStep === 1
                ? styles.tourHighlightCircle
                : undefined
            }
          >
            <DistanceRadarButton
              rings={distanceRings}
              maxDistanceKm={maxDistanceKm}
              onPress={() => setDistanceMenuOpen(true)}
            />
          </View>
        </View>

        {/* Isla derecha: Buscar (tap) / Mi Perfil (pulsación larga) */}
        <Pressable
          onPress={handleOpenSearch}
          onLongPress={handleOpenProfileSecret}
          delayLongPress={420}
          style={({ pressed }) => [
            styles.searchIsland,
            tourMounted && tourStep === 2 && styles.tourHighlightSearch,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Buscar conciertos, artistas y salas"
          accessibilityHint="Mantén pulsado para abrir tu perfil"
        >
          <Ionicons name="search" size={24} color={COLORS.text} />
        </Pressable>
      </View>

      {/* Mini guía rápida de 3 pasos la primera vez que llegas al Radar tras el tutorial */}
      {tourMounted && (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.tourOverlayHost,
            {
              bottom: dockBottomInset + FLOATING_DOCK_HEIGHT + 16,
              opacity: tourAnim,
              transform: [
                {
                  translateY: tourAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [14, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={styles.tourCard}>
            <View style={styles.tourHeader}>
              <View style={styles.tourBadge}>
                <Text style={styles.tourBadgeText}>
                  Guía rápida · {tourStep + 1}/3
                </Text>
              </View>
              <Pressable onPress={markRadarTourSeen} hitSlop={8}>
                <Text style={styles.tourSkipText}>Saltar</Text>
              </Pressable>
            </View>

            <Text style={styles.tourTitle}>
              {tourStep === 0
                ? 'Calendario y mapa de calor'
                : tourStep === 1
                ? 'Radar de distancia'
                : 'Buscador y Mi Perfil'}
            </Text>
            <Text style={styles.tourBody}>
              {tourStep === 0
                ? 'Toca la fecha de abajo para ver todo el mes por afinidad y saltar a los mejores días (o desliza a los lados).'
                : tourStep === 1
                ? 'Toca el icono de radar para alternar entre conciertos en tu ciudad, Euskadi o viajes por Europa.'
                : 'Toca la lupa para buscar artistas, salas o festivales. Mantén pulsada la lupa para abrir tu Perfil y tu Retrato Musical.'}
            </Text>

            <View style={styles.tourFooter}>
              <View style={styles.tourDotsRow}>
                {[0, 1, 2].map((idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.tourDot,
                      idx === tourStep && styles.tourDotActive,
                    ]}
                  />
                ))}
              </View>
              <Pressable
                onPress={() => {
                  if (tourStep < 2) {
                    setTourStep((s) => (s + 1) as 0 | 1 | 2);
                  } else {
                    markRadarTourSeen();
                  }
                }}
                style={({ pressed }) => [
                  styles.tourNextBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.tourNextBtnText}>
                  {tourStep < 2 ? 'Siguiente' : '¡Entendido!'}
                </Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      )}

      {/* Popover flotante de anillos de distancia */}
      <DistanceRadarPopover
        visible={distanceMenuOpen}
        bottomOffset={dockBottomInset + FLOATING_DOCK_HEIGHT + 12}
        rings={distanceRings}
        maxDistanceKm={maxDistanceKm}
        onSelectDistance={handleSelectDistance}
        onClose={() => setDistanceMenuOpen(false)}
      />

      {/* Bottom sheet de calendario vertical */}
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
              scoringWeights={selectorInput.scoringWeights}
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
  loadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageContainer: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: SPACING.md,
  },
  floatingDockWrap: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  mainIsland: {
    flex: 1,
    height: FLOATING_DOCK_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 8,
    gap: 8,
    borderRadius: FLOATING_DOCK_HEIGHT / 2,
    backgroundColor: 'rgba(22, 26, 34, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.13)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.48,
    shadowRadius: 16,
    elevation: 12,
  },
  dateTrigger: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dateLabel: {
    fontSize: 16.5,
    fontWeight: '800',
    color: COLORS.text,
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  todayIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayMiniCal: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'flex-end',
    backgroundColor: COLORS.bg,
  },
  todayMiniCalTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 5,
    backgroundColor: COLORS.accent,
  },
  todayMiniCalDay: {
    fontSize: 9.5,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 12,
    marginBottom: 0.5,
  },
  islandDivider: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  searchIsland: {
    width: FLOATING_DOCK_HEIGHT,
    height: FLOATING_DOCK_HEIGHT,
    borderRadius: FLOATING_DOCK_HEIGHT / 2,
    backgroundColor: 'rgba(22, 26, 34, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.48,
    shadowRadius: 16,
    elevation: 12,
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
  tourHighlightPill: {
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  tourHighlightCircle: {
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  tourHighlightSearch: {
    borderColor: COLORS.accent,
    borderWidth: 2,
  },
  tourOverlayHost: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
    zIndex: 40,
  },
  tourCard: {
    backgroundColor: 'rgba(18, 22, 34, 0.97)',
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    padding: SPACING.md,
    gap: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 18,
    elevation: 14,
  },
  tourHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tourBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  tourBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#D8CEFF',
  },
  tourSkipText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  tourTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: COLORS.text,
  },
  tourBody: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  tourFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  tourDotsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  tourDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.border,
  },
  tourDotActive: {
    width: 18,
    backgroundColor: COLORS.accent,
  },
  tourNextBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  tourNextBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
