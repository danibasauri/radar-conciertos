import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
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
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { slugify } from '../adapters/shared/normalization';
import { ArtistPreviewButton } from '../components/ArtistPreviewControls';
import { EventCard } from '../components/EventCard';
import { BalatroVoteCard } from '../components/GamificationEffects';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from '../components/RatingControls';
import { useSignalFaderDragging } from '../components/SignalFaderOverlay';
import { UnderlineTabs, type UnderlineTabItem } from '../components/UnderlineTabs';
import type { RootStackParamList } from '../navigation/navigationService';
import {
  useAppActions,
  useArtistById,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import { useAffinityPalette } from '../state/paletteState';
import {
  buildSearchIndex,
  executeGlobalSearch,
  getCachedSearchIndex,
  normalizeSearchText,
  type SearchArtistResult,
  type SearchEventResult,
  type SearchIndex,
  type SearchScope,
  type SearchVenueResult,
} from '../state/search';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
  type ThermalLevel,
  type ThermalTierSpec,
} from '../theme';
import type { Artist, EventIntent } from '../types';
import {
  getLocalArtistSuggestions,
  mergeSuggestions,
  searchRemoteArtists,
} from '../utils/autocomplete';
import { formatDistanceKm } from '../utils/format';
import { useTodayDateKey } from '../utils/useTodayDateKey';
import {
  loadSearchHistory,
  pushSearchHistoryItem,
  removeSearchHistoryItem,
  saveSearchHistory,
} from '../utils/searchHistory';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

const ALL_PREVIEW_ARTISTS = 4;
const ALL_PREVIEW_VENUES = 4;
const ALL_PREVIEW_EVENTS = 6;

interface ScopeOption {
  id: SearchScope;
  label: string;
}

const SCOPE_OPTIONS: ScopeOption[] = [
  { id: 'all', label: 'Todo' },
  { id: 'events', label: 'Eventos' },
  { id: 'artists', label: 'Artistas' },
  { id: 'venues', label: 'Salas' },
  { id: 'festivals', label: 'Festivales' },
];

type SearchListItem =
  | { type: 'zero_recent'; id: string; items: string[] }
  | {
      type: 'section_header';
      id: string;
      title: string;
      subtitle?: string;
      actionLabel?: string;
      targetScope?: SearchScope;
    }
  | {
      type: 'past_hint';
      id: string;
      hiddenCount: number;
      mentionsYear: boolean;
      label: string;
    }
  | { type: 'artist'; id: string; item: SearchArtistResult }
  | { type: 'venue'; id: string; item: SearchVenueResult }
  | { type: 'event'; id: string; item: SearchEventResult }
  | { type: 'remote_header'; id: string; loading: boolean }
  | { type: 'remote_artist'; id: string; name: string }
  | { type: 'indexing'; id: string }
  | {
      type: 'empty';
      id: string;
      title: string;
      subtitle: string;
      hiddenPastCount?: number;
    };

function getArtistThermalBarColor(
  artist: Artist,
  thermal: Record<ThermalLevel, ThermalTierSpec>
): string {
  if (artist.status === 'idol') return thermal.peak.solid;
  if (artist.status === 'love') return thermal.hot.solid;
  if (artist.status === 'like') return thermal.warm.solid;
  if (artist.status === 'muted') return thermal.discard.solid;
  return COLORS.border;
}

interface ArtistResultRowProps {
  item: SearchArtistResult;
  includePast: boolean;
  onPressArtist: (artistId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
}

const ArtistResultRow = React.memo<ArtistResultRowProps>(
  ({ item, includePast, onPressArtist, onToggleArtistStatus }) => {
    const { upcomingCount, pastCount, nearestUpcomingCity } = item;
    const artist = useArtistById(item.artist.id) ?? item.artist;
    const { thermal } = useAffinityPalette();
    const isMuted = artist.status === 'muted';
    const barColor = getArtistThermalBarColor(artist, thermal);

    const datesLabel = useMemo(() => {
      if (upcomingCount > 0) {
        const base =
          upcomingCount === 1
            ? '1 próxima fecha'
            : `${upcomingCount} próximas fechas`;
        return nearestUpcomingCity ? `${base} · ${nearestUpcomingCity}` : base;
      }
      if (includePast && pastCount > 0) {
        return pastCount === 1
          ? '1 fecha pasada'
          : `${pastCount} fechas pasadas`;
      }
      return 'Sin fechas próximas en catálogo';
    }, [upcomingCount, pastCount, nearestUpcomingCity, includePast]);

    return (
      <BalatroVoteCard
        entityId={artist.id}
        status={artist.status}
        style={[styles.artistCard, isMuted && styles.cardDimmed]}
      >
        <View style={[styles.rowThermalBar, { backgroundColor: barColor }]} />
        <View style={styles.artistCardTop}>
          <ArtistPreviewButton artistName={artist.name} size="sm" />

          <Pressable
            onPress={() => onPressArtist(artist.id)}
            style={({ pressed }) => [
              styles.artistInfoCol,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.nameRow}>
              <Text style={styles.artistName} numberOfLines={1}>
                {artist.name}
              </Text>
              {isMuted && (
                <View style={styles.mutedBadge}>
                  <Text style={styles.mutedBadgeText}>OFF</Text>
                </View>
              )}
            </View>

            {artist.tags.length > 0 && (
              <Text style={styles.artistTags} numberOfLines={1}>
                {artist.tags.slice(0, 3).join(' · ')}
              </Text>
            )}

            <Text
              style={[
                styles.datesMeta,
                upcomingCount === 0 && styles.datesMetaEmpty,
              ]}
              numberOfLines={1}
            >
              {datesLabel}
            </Text>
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
  }
);

interface VenueResultRowProps {
  item: SearchVenueResult;
  includePast: boolean;
  onPressVenue: (venueId: string) => void;
}

const VenueResultRow = React.memo<VenueResultRowProps>(
  ({ item, includePast, onPressVenue }) => {
    const { venue, distanceKm, upcomingCount, pastCount } = item;

    const countLabel =
      upcomingCount > 0
        ? upcomingCount === 1
          ? '1 concierto próximo'
          : `${upcomingCount} conciertos próximos`
        : includePast && pastCount > 0
        ? pastCount === 1
          ? '1 evento pasado'
          : `${pastCount} eventos pasados`
        : 'Sin fechas próximas en catálogo';

    return (
      <Pressable
        onPress={() => onPressVenue(venue.id)}
        style={({ pressed }) => [styles.venueCard, pressed && styles.pressed]}
      >
        <View style={styles.venueInfo}>
          <Text style={styles.venueName} numberOfLines={1}>
            {venue.name}
          </Text>
          <Text style={styles.venueMeta} numberOfLines={1}>
            {venue.neighborhood ? `${venue.neighborhood}, ` : ''}
            {venue.city} · {formatDistanceKm(distanceKm)}
          </Text>
          <Text
            style={[
              styles.datesMeta,
              upcomingCount === 0 && styles.datesMetaEmpty,
            ]}
            numberOfLines={1}
          >
            {countLabel}
          </Text>
        </View>

        <Ionicons
          name="chevron-forward"
          size={17}
          color={COLORS.textMuted}
        />
      </Pressable>
    );
  }
);

interface RemoteArtistRowProps {
  name: string;
  onOpenRemoteArtist: (name: string) => void;
  onRateRemoteArtist: (name: string, status: ToggleableArtistStatus) => void;
}

const RemoteArtistRow = React.memo<RemoteArtistRowProps>(
  ({ name, onOpenRemoteArtist, onRateRemoteArtist }) => (
    <BalatroVoteCard
      entityId={`remote:${name}`}
      status="neutral"
      style={styles.artistCard}
    >
      <View style={[styles.rowThermalBar, { backgroundColor: COLORS.border }]} />
      <View style={styles.artistCardTop}>
        <ArtistPreviewButton artistName={name} size="sm" />

        <Pressable
          onPress={() => onOpenRemoteArtist(name)}
          style={({ pressed }) => [
            styles.artistInfoCol,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.artistName} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.datesMetaEmpty} numberOfLines={1}>
            Sin fechas aún · Añadir a tu perfil
          </Text>
        </Pressable>

        <RatingControls
          status="neutral"
          onToggle={(target) => onRateRemoteArtist(name, target)}
          artistName={name}
          variant="icons"
        />
      </View>
    </BalatroVoteCard>
  )
);

interface EventResultRowProps {
  item: SearchEventResult;
  homeCity: string;
  onPressEvent: (eventId: string, forDay?: string) => void;
  onPressArtist: (artistId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
  onToggleIntent: (eventId: string, intent: EventIntent) => void;
}

const EventResultRow = React.memo<EventResultRowProps>(
  ({
    item,
    homeCity,
    onPressEvent,
    onPressArtist,
    onToggleArtistStatus,
    onToggleIntent,
  }) => {
    const isPassed = item.scored.event.intent === 'passed';
    const hasBadges = item.isPast || isPassed || item.allMuted;

    return (
      <View style={hasBadges ? styles.eventRowAnnotated : undefined}>
        {hasBadges && (
          <View style={styles.eventBadgesRow}>
            {item.isPast && (
              <View style={styles.pastBadge}>
                <Ionicons
                  name="time-outline"
                  size={10}
                  color={COLORS.textSecondary}
                />
                <Text style={styles.pastBadgeText}>PASADO</Text>
              </View>
            )}
            {isPassed && (
              <View style={styles.passedBadge}>
                <Text style={styles.passedBadgeText}>DESCARTADO</Text>
              </View>
            )}
            {item.allMuted && (
              <View style={styles.mutedBadge}>
                <Text style={styles.mutedBadgeText}>ARTISTA EN OFF</Text>
              </View>
            )}
          </View>
        )}

        <EventCard
          scored={item.scored}
          homeCity={homeCity}
          onPressEvent={onPressEvent}
          onPressArtist={onPressArtist}
          onToggleArtistStatus={onToggleArtistStatus}
          onToggleIntent={onToggleIntent}
        />
      </View>
    );
  }
);

export const SearchScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const {
    toggleArtistStatus,
    rateTunerArtist,
    toggleEventIntent,
    loadPastEventsArchive,
  } = useAppActions();
  const selectorInput = useScoringSelectorInput();
  const audioPlayerActive = useIsAudioPreviewActive();
  const isFaderDragging = useSignalFaderDragging();
  // Defer search re-execution across votes & back-navigation so transitions and button taps stay instant
  const deferredSelectorInput = useDeferredValue(selectorInput);

  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const listRef = useRef<FlatList<SearchListItem> | null>(null);
  const todayKey = useTodayDateKey();

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const deferredQuery = useDeferredValue(debouncedQuery);
  const [scope, setScope] = useState<SearchScope>('all');
  const [includePast, setIncludePast] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
    }, 120);
    return () => clearTimeout(timer);
  }, [query]);

  const [history, setHistory] = useState<string[]>([]);
  const [remoteArtists, setRemoteArtists] = useState<string[]>([]);
  const [remoteLoading, setRemoteLoading] = useState(false);

  // Never persist search state across visits: always start clean with recent searches
  // visible and focus the search input so the keyboard opens immediately.
  useFocusEffect(
    useCallback(() => {
      setQuery('');
      setDebouncedQuery('');
      setScope('all');
      setIncludePast(false);
      setRemoteArtists([]);
      setRemoteLoading(false);
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 100);
      return () => {
        clearTimeout(timer);
      };
    }, [])
  );

  useEffect(() => {
    let active = true;
    void loadSearchHistory().then((items) => {
      if (active) setHistory(items);
    });
    return () => {
      active = false;
    };
  }, []);

  const recordHistoryTerm = useCallback((term: string) => {
    setHistory((prev) => {
      const next = pushSearchHistoryItem(prev, term);
      if (next !== prev) {
        void saveSearchHistory(next);
      }
      return next;
    });
  }, []);

  const handleRemoveHistoryTerm = useCallback((term: string) => {
    setHistory((prev) => {
      const next = removeSearchHistoryItem(prev, term);
      void saveSearchHistory(next);
      return next;
    });
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
    void saveSearchHistory([]);
  }, []);

  // Instant navigation transition: read cached SearchIndex synchronously on mount, and if not built yet,
  // build it after the screen transition settles so pressing the Search button never stalls.
  const [searchIndex, setSearchIndex] = useState<SearchIndex | null>(() =>
    getCachedSearchIndex(
      {
        homeLocation: selectorInput.homeLocation,
        catalogVersion: selectorInput.catalogVersion,
      },
      todayKey
    )
  );

  const latestCatalogRef = useRef(deferredSelectorInput);
  latestCatalogRef.current = deferredSelectorInput;

  useEffect(() => {
    const cached = getCachedSearchIndex(
      {
        homeLocation: deferredSelectorInput.homeLocation,
        catalogVersion: deferredSelectorInput.catalogVersion,
      },
      todayKey
    );
    if (cached) {
      setSearchIndex(cached);
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const rafId = requestAnimationFrame(() => {
      if (cancelled) return;
      // Wait for the fade_from_bottom screen transition to settle before indexing
      timerId = setTimeout(() => {
        if (cancelled) return;
        const snap = latestCatalogRef.current;
        const built = buildSearchIndex(
          {
            artistsById: snap.artistsById,
            venuesById: snap.venuesById,
            eventsById: snap.eventsById,
            homeLocation: snap.homeLocation,
            catalogVersion: snap.catalogVersion,
          },
          todayKey
        );
        if (!cancelled) {
          setSearchIndex(built);
        }
      }, 180);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [
    deferredSelectorInput.catalogVersion,
    deferredSelectorInput.homeLocation,
    todayKey,
  ]);

  const currentYear = useMemo(
    () => Number.parseInt(todayKey.slice(0, 4), 10),
    [todayKey]
  );

  // If the user explicitly types a past 4-digit year (e.g. "bbk 2019", "primavera 2022"),
  // automatically include historical results unless the user explicitly toggles the chip off.
  const queriedPastYear = useMemo(() => {
    const match = deferredQuery.match(/\b(19[7-9]\d|20\d{2})\b/);
    if (!match) return null;
    const year = Number.parseInt(match[1], 10);
    return !Number.isNaN(year) && year <= currentYear ? year : null;
  }, [deferredQuery, currentYear]);

  const [pastYearDismissed, setPastYearDismissed] = useState(false);
  useEffect(() => {
    setPastYearDismissed(false);
  }, [queriedPastYear]);

  const effectiveIncludePast =
    includePast || (queriedPastYear !== null && !pastYearDismissed);

  const handleToggleIncludePast = useCallback(() => {
    if (queriedPastYear !== null) {
      if (effectiveIncludePast) {
        setIncludePast(false);
        setPastYearDismissed(true);
      } else {
        setPastYearDismissed(false);
        setIncludePast(true);
      }
      return;
    }
    setIncludePast((prev) => !prev);
  }, [queriedPastYear, effectiveIncludePast]);

  // On-demand fetch of compact `public/past-events.json` when user searches past events
  useEffect(() => {
    if (!effectiveIncludePast) return;
    void loadPastEventsArchive();
  }, [effectiveIncludePast, loadPastEventsArchive]);

  const searchResults = useMemo(() => {
    if (!searchIndex) {
      return {
        query: deferredQuery,
        hasQuery: deferredQuery.trim().length > 0,
        artists: [],
        venues: [],
        events: [],
        festivals: [],
        totalArtists: 0,
        totalVenues: 0,
        totalEvents: 0,
        totalFestivals: 0,
        sectionOrder: ['artists', 'venues', 'events'] as Array<
          'artists' | 'venues' | 'events'
        >,
        hiddenPastEventCount: 0,
        hiddenPastFestivalCount: 0,
        mentionsYear: queriedPastYear !== null,
      };
    }
    return executeGlobalSearch(searchIndex, deferredSelectorInput, deferredQuery, {
      includePast: effectiveIncludePast,
      scope,
    });
  }, [
    searchIndex,
    deferredSelectorInput,
    deferredQuery,
    effectiveIncludePast,
    scope,
    queriedPastYear,
  ]);

  const knownArtistNormNames = useMemo(() => {
    const set = new Set<string>();
    for (const entry of searchIndex?.artists ?? []) {
      if (entry.primaryNorm) set.add(entry.primaryNorm);
    }
    return set;
  }, [searchIndex?.artists]);

  // Remote artist autocomplete (iTunes API + local curated fallback) for acts without gigs yet
  const shouldFetchRemoteArtists =
    deferredQuery.trim().length >= 2 &&
    (scope === 'all' || scope === 'artists');

  useEffect(() => {
    const trimmed = deferredQuery.trim();
    if (!shouldFetchRemoteArtists || trimmed.length < 2) {
      setRemoteArtists([]);
      setRemoteLoading(false);
      return;
    }

    const filterUnknown = (names: string[]) =>
      names
        .filter((name) => {
          const norm = normalizeSearchText(name);
          return Boolean(norm && !knownArtistNormNames.has(norm));
        })
        .slice(0, 5);

    const localFallback = filterUnknown(getLocalArtistSuggestions(trimmed, [], 6));
    setRemoteArtists(localFallback);
    setRemoteLoading(true);

    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchRemoteArtists(trimmed, controller.signal, 8)
        .then((remote) => {
          if (controller.signal.aborted) return;
          const merged = mergeSuggestions(localFallback, remote, 10);
          setRemoteArtists(filterUnknown(merged));
        })
        .catch(() => {
          // Keep localFallback on offline/timeout
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setRemoteLoading(false);
          }
        });
    }, 280);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [deferredQuery, shouldFetchRemoteArtists, knownArtistNormNames]);

  const handleSelectScope = useCallback((nextScope: SearchScope) => {
    setScope(nextScope);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  const handleApplySuggestionTerm = useCallback((term: string) => {
    setQuery(term);
    setDebouncedQuery(term);
    setScope('all');
    Keyboard.dismiss();
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  const handleOpenEvent = useCallback(
    (eventId: string, forDay?: string) => {
      if (query.trim().length >= 2) recordHistoryTerm(query);
      navigation.navigate('EventDetail', { eventId, forDay });
    },
    [navigation, query, recordHistoryTerm]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      if (query.trim().length >= 2) recordHistoryTerm(query);
      navigation.navigate('ArtistDetail', { artistId });
    },
    [navigation, query, recordHistoryTerm]
  );

  const handleOpenVenue = useCallback(
    (venueId: string) => {
      if (query.trim().length >= 2) recordHistoryTerm(query);
      navigation.navigate('VenueDetail', { venueId });
    },
    [navigation, query, recordHistoryTerm]
  );

  const buildManualArtistFromName = useCallback((name: string): Artist => {
    const clean = name.trim();
    const slug = slugify(clean) || 'artist';
    return {
      id: `a-live-${slug}`,
      name: clean,
      status: 'neutral',
      source: 'manual',
      tags: [],
    };
  }, []);

  const handleRateRemoteArtist = useCallback(
    (name: string, targetStatus: ToggleableArtistStatus) => {
      const artist = buildManualArtistFromName(name);
      rateTunerArtist(artist, targetStatus);
      recordHistoryTerm(name);
    },
    [buildManualArtistFromName, rateTunerArtist, recordHistoryTerm]
  );

  const handleOpenRemoteArtist = useCallback(
    (name: string) => {
      const artist = buildManualArtistFromName(name);
      recordHistoryTerm(name);
      navigation.navigate('ArtistDetail', {
        artistId: artist.id,
        fallbackName: artist.name,
      });
    },
    [buildManualArtistFromName, recordHistoryTerm, navigation]
  );

  const handleEnablePast = useCallback(() => {
    setIncludePast(true);
  }, []);

  const rawListItems = useMemo<SearchListItem[]>(() => {
    const items: SearchListItem[] = [];
    const {
      hasQuery,
      artists,
      venues,
      events,
      festivals,
      totalArtists,
      totalVenues,
      totalEvents,
      totalFestivals,
      sectionOrder,
      hiddenPastEventCount,
      hiddenPastFestivalCount,
      mentionsYear,
    } = searchResults;

    // 1. Zero-state (`Todo` without query): búsquedas recientes únicamente
    if (!hasQuery && scope === 'all') {
      if (history.length > 0) {
        items.push({ type: 'zero_recent', id: 'zero-recent', items: history });
      }
      return items;
    }

    // While the search index builds lazily right after screen transition (first open only)
    if (!searchIndex) {
      items.push({ type: 'indexing', id: 'indexing' });
      return items;
    }

    // 2. Active query in `all` scope: grouped & dynamically ordered sections
    if (hasQuery && scope === 'all') {
      if (!effectiveIncludePast && hiddenPastEventCount > 0) {
        items.push({
          type: 'past_hint',
          id: 'past-hint-all',
          hiddenCount: hiddenPastEventCount,
          mentionsYear,
          label:
            hiddenPastEventCount === 1
              ? 'Hay 1 evento pasado que coincide'
              : `Hay ${hiddenPastEventCount} eventos pasados que coinciden`,
        });
      }

      for (const section of sectionOrder) {
        if (section === 'artists' && artists.length > 0) {
          items.push({
            type: 'section_header',
            id: 'hdr-artists',
            title: `Artistas (${totalArtists})`,
            actionLabel:
              totalArtists > ALL_PREVIEW_ARTISTS
                ? `Ver los ${totalArtists}`
                : undefined,
            targetScope: 'artists',
          });
          for (const a of artists.slice(0, ALL_PREVIEW_ARTISTS)) {
            items.push({ type: 'artist', id: `a-${a.artist.id}`, item: a });
          }
        } else if (section === 'venues' && venues.length > 0) {
          items.push({
            type: 'section_header',
            id: 'hdr-venues',
            title: `Salas (${totalVenues})`,
            actionLabel:
              totalVenues > ALL_PREVIEW_VENUES
                ? `Ver las ${totalVenues}`
                : undefined,
            targetScope: 'venues',
          });
          for (const v of venues.slice(0, ALL_PREVIEW_VENUES)) {
            items.push({ type: 'venue', id: `v-${v.venue.id}`, item: v });
          }
        } else if (section === 'events' && events.length > 0) {
          items.push({
            type: 'section_header',
            id: 'hdr-events',
            title: `Eventos (${totalEvents})`,
            actionLabel:
              totalEvents > ALL_PREVIEW_EVENTS
                ? `Ver los ${totalEvents}`
                : undefined,
            targetScope: 'events',
          });
          for (const ev of events.slice(0, ALL_PREVIEW_EVENTS)) {
            items.push({
              type: 'event',
              id: `e-${ev.scored.event.id}`,
              item: ev,
            });
          }
        }
      }

      if (shouldFetchRemoteArtists && (remoteArtists.length > 0 || remoteLoading)) {
        items.push({
          type: 'remote_header',
          id: 'hdr-remote',
          loading: remoteLoading,
        });
        for (const name of remoteArtists) {
          items.push({
            type: 'remote_artist',
            id: `remote-${normalizeSearchText(name)}`,
            name,
          });
        }
      }

      const hasAnyResult =
        artists.length > 0 ||
        venues.length > 0 ||
        events.length > 0 ||
        remoteArtists.length > 0 ||
        remoteLoading;

      if (!hasAnyResult) {
        items.push({
          type: 'empty',
          id: 'empty-all',
          title: `Sin resultados para "${deferredQuery.trim()}"`,
          subtitle:
            hiddenPastEventCount > 0 && !effectiveIncludePast
              ? 'No hay próximos planes, pero existen coincidencias en eventos pasados.'
              : 'Prueba con otro artista, sala, ciudad (ej. Donostia, Bilbao, Madrid) o género (#techno, #post-punk).',
          hiddenPastCount: !effectiveIncludePast ? hiddenPastEventCount : 0,
        });
      }

      return items;
    }

    // 3. Single-category scopes (with or without query)
    if (scope === 'venues') {
      items.push({
        type: 'section_header',
        id: 'hdr-scope-venues',
        title: hasQuery ? `Salas (${totalVenues})` : `Todas las salas (${totalVenues})`,
        subtitle: 'Ordenadas por cercanía y programación próxima',
      });
      if (venues.length === 0) {
        items.push({
          type: 'empty',
          id: 'empty-venues',
          title: 'Sin salas que coincidan',
          subtitle: 'Prueba buscando por nombre de sala, barrio o ciudad.',
        });
      } else {
        for (const v of venues) {
          items.push({ type: 'venue', id: `v-${v.venue.id}`, item: v });
        }
      }
      return items;
    }

    if (scope === 'artists') {
      items.push({
        type: 'section_header',
        id: 'hdr-scope-artists',
        title: hasQuery ? `Artistas (${totalArtists})` : 'Artistas destacados',
        subtitle: hasQuery
          ? 'Valora artistas o escucha previews directamente'
          : 'Tus artistas valorados y artistas con próximas fechas',
      });
      for (const a of artists) {
        items.push({ type: 'artist', id: `a-${a.artist.id}`, item: a });
      }
      if (shouldFetchRemoteArtists && (remoteArtists.length > 0 || remoteLoading)) {
        items.push({
          type: 'remote_header',
          id: 'hdr-remote-scope',
          loading: remoteLoading,
        });
        for (const name of remoteArtists) {
          items.push({
            type: 'remote_artist',
            id: `remote-${normalizeSearchText(name)}`,
            name,
          });
        }
      }
      if (artists.length === 0 && remoteArtists.length === 0 && !remoteLoading) {
        items.push({
          type: 'empty',
          id: 'empty-artists',
          title: 'Sin artistas que coincidan',
          subtitle:
            'Escribe al menos 2 letras para buscar también artistas sin conciertos próximos.',
        });
      }
      return items;
    }

    if (scope === 'festivals') {
      if (!effectiveIncludePast && hiddenPastFestivalCount > 0) {
        items.push({
          type: 'past_hint',
          id: 'past-hint-festivals',
          hiddenCount: hiddenPastFestivalCount,
          mentionsYear,
          label:
            hiddenPastFestivalCount === 1
              ? 'Hay 1 festival pasado disponible'
              : `Hay ${hiddenPastFestivalCount} festivales pasados disponibles`,
        });
      }
      items.push({
        type: 'section_header',
        id: 'hdr-scope-festivals',
        title: `Festivales (${totalFestivals})`,
        subtitle: 'Ordenados por afinidad con tu perfil',
      });
      if (festivals.length === 0) {
        items.push({
          type: 'empty',
          id: 'empty-festivals',
          title: 'Sin festivales encontrados',
          subtitle:
            hiddenPastFestivalCount > 0 && !effectiveIncludePast
              ? 'Activa "Pasados" para ver ediciones anteriores.'
              : 'Prueba buscando por nombre de festival, ciudad o artista del cartel.',
          hiddenPastCount: !effectiveIncludePast ? hiddenPastFestivalCount : 0,
        });
      } else {
        for (const ev of festivals) {
          items.push({
            type: 'event',
            id: `f-${ev.scored.event.id}`,
            item: ev,
          });
        }
      }
      return items;
    }

    // scope === 'events'
    if (!effectiveIncludePast && hiddenPastEventCount > 0) {
      items.push({
        type: 'past_hint',
        id: 'past-hint-events',
        hiddenCount: hiddenPastEventCount,
        mentionsYear,
        label:
          hiddenPastEventCount === 1
            ? 'Hay 1 evento pasado que coincide'
            : `Hay ${hiddenPastEventCount} eventos pasados que coinciden`,
      });
    }
    items.push({
      type: 'section_header',
      id: 'hdr-scope-events',
      title: hasQuery
        ? `Eventos (${totalEvents})`
        : `Próximos destacados (${totalEvents})`,
      subtitle: hasQuery
        ? 'Incluye coincidencias por título, artista, sala, ciudad o género'
        : 'Ordenados por afinidad del Radar',
    });
    if (events.length === 0) {
      items.push({
        type: 'empty',
        id: 'empty-events',
        title: 'Sin eventos que coincidan',
        subtitle:
          hiddenPastEventCount > 0 && !effectiveIncludePast
            ? 'Activa "Pasados" para incluir eventos anteriores.'
            : 'Prueba con combinaciones como "techno bilbao" o "donostia julio".',
        hiddenPastCount: !effectiveIncludePast ? hiddenPastEventCount : 0,
      });
    } else {
      for (const ev of events) {
        items.push({
          type: 'event',
          id: `e-${ev.scored.event.id}`,
          item: ev,
        });
      }
    }
    return items;
  }, [
    searchResults,
    scope,
    history,
    effectiveIncludePast,
    shouldFetchRemoteArtists,
    remoteArtists,
    remoteLoading,
    deferredQuery,
  ]);

  // Freeze result row order for the active query/scope so rating or muting an artist/event
  // updates the row in place instead of jumping it under the user's finger.
  const frozenSearchOrderRef = useRef<{
    key: string;
    ids: string[];
    byId: Map<string, SearchListItem>;
  } | null>(null);
  const searchOrderKey = `${deferredQuery.trim().toLowerCase()}::${scope}::${
    effectiveIncludePast ? 'past' : 'upcoming'
  }::${searchIndex ? 'ready' : 'indexing'}`;

  const listItems = useMemo<SearchListItem[]>(() => {
    const isFreezeable =
      Boolean(searchIndex) &&
      !(scope === 'all' && deferredQuery.trim().length === 0);
    if (!isFreezeable) {
      frozenSearchOrderRef.current = null;
      return rawListItems;
    }

    const currentById = new Map<string, SearchListItem>();
    for (const item of rawListItems) {
      currentById.set(item.id, item);
    }

    if (
      !frozenSearchOrderRef.current ||
      frozenSearchOrderRef.current.key !== searchOrderKey
    ) {
      frozenSearchOrderRef.current = {
        key: searchOrderKey,
        ids: rawListItems.map((item) => item.id),
        byId: currentById,
      };
      return rawListItems;
    }

    const frozen = frozenSearchOrderRef.current;
    const ordered: SearchListItem[] = [];
    const seen = new Set<string>();
    for (const id of frozen.ids) {
      if (seen.has(id)) continue;
      const liveItem = currentById.get(id);
      if (liveItem) {
        ordered.push(liveItem);
        frozen.byId.set(id, liveItem);
        seen.add(id);
      } else {
        const previous = frozen.byId.get(id);
        // Keep rated artist/event cards pinned in place even if score drops them out of top-N preview,
        // refreshing artist status from live state so the SignalBarsIcon reflects the new vote immediately.
        if (previous && previous.type === 'artist') {
          const liveArtist =
            deferredSelectorInput.artistsById[previous.item.artist.id];
          const refreshed: SearchListItem = liveArtist
            ? { ...previous, item: { ...previous.item, artist: liveArtist } }
            : previous;
          ordered.push(refreshed);
          frozen.byId.set(id, refreshed);
          seen.add(id);
        } else if (previous && previous.type === 'event') {
          ordered.push(previous);
          seen.add(id);
        }
      }
    }
    for (const item of rawListItems) {
      if (seen.has(item.id)) continue;
      ordered.push(item);
      seen.add(item.id);
      frozen.ids.push(item.id);
      frozen.byId.set(item.id, item);
    }
    return ordered;
  }, [
    rawListItems,
    searchOrderKey,
    searchIndex,
    scope,
    deferredQuery,
    deferredSelectorInput.artistsById,
  ]);

  const getScopeCount = useCallback(
    (id: SearchScope): number | null => {
      if (!searchResults.hasQuery) return null;
      if (id === 'events') return searchResults.totalEvents;
      if (id === 'artists') return searchResults.totalArtists;
      if (id === 'venues') return searchResults.totalVenues;
      if (id === 'festivals') return searchResults.totalFestivals;
      return null;
    },
    [searchResults]
  );

  const scopeTabs = useMemo<UnderlineTabItem<SearchScope>[]>(
    () =>
      SCOPE_OPTIONS.map((opt) => {
        const count = getScopeCount(opt.id);
        return {
          key: opt.id,
          label: opt.label,
          ...(typeof count === 'number' && count > 0 ? { count } : {}),
        };
      }),
    [getScopeCount]
  );

  const renderItem = useCallback(
    ({ item }: { item: SearchListItem }) => {
      switch (item.type) {
        case 'zero_recent':
          return (
            <View style={styles.zeroBlock}>
              <View style={styles.zeroBlockHeader}>
                <Text style={styles.sectionTitle}>BÚSQUEDAS RECIENTES</Text>
                <Pressable onPress={handleClearHistory} hitSlop={8}>
                  <Text style={styles.clearLink}>BORRAR</Text>
                </Pressable>
              </View>
              <View style={styles.chipsWrap}>
                {item.items.map((term) => (
                  <View key={term} style={styles.recentChip}>
                    <Pressable
                      onPress={() => handleApplySuggestionTerm(term)}
                      style={styles.recentChipMain}
                    >
                      <Ionicons
                        name="time-outline"
                        size={12}
                        color={COLORS.textMuted}
                      />
                      <Text style={styles.recentChipText} numberOfLines={1}>
                        {term}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => handleRemoveHistoryTerm(term)}
                      hitSlop={6}
                      accessibilityLabel={`Eliminar ${term} del historial`}
                    >
                      <Ionicons
                        name="close"
                        size={13}
                        color={COLORS.textMuted}
                      />
                    </Pressable>
                  </View>
                ))}
              </View>
            </View>
          );

        case 'section_header':
          return (
            <View style={styles.sectionHeader}>
              <View style={styles.sectionHeaderLeft}>
                <Text style={styles.sectionTitle}>
                  {item.title.toUpperCase()}
                </Text>
                {item.subtitle && (
                  <Text style={styles.sectionSubtitle}>{item.subtitle}</Text>
                )}
              </View>
              {item.actionLabel && item.targetScope && (
                <Pressable
                  onPress={() => handleSelectScope(item.targetScope!)}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.seeAllBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.seeAllText}>
                    {item.actionLabel.toUpperCase()}
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={13}
                    color={COLORS.textPrimary}
                  />
                </Pressable>
              )}
            </View>
          );

        case 'past_hint':
          return (
            <Pressable
              onPress={handleEnablePast}
              style={({ pressed }) => [
                styles.pastHintBanner,
                item.mentionsYear && styles.pastHintBannerHighlight,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name="time-outline"
                size={15}
                color={COLORS.textSecondary}
              />
              <Text style={styles.pastHintText} numberOfLines={2}>
                {item.label}
              </Text>
              <Text style={styles.pastHintAction}>MOSTRAR</Text>
            </Pressable>
          );

        case 'artist':
          return (
            <ArtistResultRow
              item={item.item}
              includePast={effectiveIncludePast}
              onPressArtist={handleOpenArtist}
              onToggleArtistStatus={toggleArtistStatus}
            />
          );

        case 'venue':
          return (
            <VenueResultRow
              item={item.item}
              includePast={effectiveIncludePast}
              onPressVenue={handleOpenVenue}
            />
          );

        case 'event':
          return (
            <EventResultRow
              item={item.item}
              homeCity={selectorInput.homeLocation.city}
              onPressEvent={handleOpenEvent}
              onPressArtist={handleOpenArtist}
              onToggleArtistStatus={toggleArtistStatus}
              onToggleIntent={toggleEventIntent}
            />
          );

        case 'remote_header':
          return (
            <View style={styles.sectionHeader}>
              <View style={styles.sectionHeaderLeft}>
                <Text style={styles.sectionTitle}>
                  AÑADIR A TU PERFIL (SIN FECHAS AÚN)
                </Text>
                <Text style={styles.sectionSubtitle}>
                  Valóralos para que el Radar los detecte cuando anuncien gira
                </Text>
              </View>
              {item.loading && (
                <ActivityIndicator size="small" color={COLORS.accent} />
              )}
            </View>
          );

        case 'remote_artist':
          return (
            <RemoteArtistRow
              name={item.name}
              onOpenRemoteArtist={handleOpenRemoteArtist}
              onRateRemoteArtist={handleRateRemoteArtist}
            />
          );

        case 'indexing':
          return (
            <View style={styles.emptyBox}>
              <ActivityIndicator size="small" color={COLORS.accent} />
              <Text style={styles.emptySubtitle}>Preparando buscador…</Text>
            </View>
          );

        case 'empty':
          return (
            <View style={styles.emptyBox}>
              <Ionicons
                name="search-outline"
                size={34}
                color={COLORS.textMuted}
              />
              <Text style={styles.emptyTitle}>{item.title}</Text>
              <Text style={styles.emptySubtitle}>{item.subtitle}</Text>
              {Boolean(item.hiddenPastCount && item.hiddenPastCount > 0) && (
                <Pressable
                  onPress={handleEnablePast}
                  style={({ pressed }) => [
                    styles.emptyActionBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="time-outline"
                    size={14}
                    color={COLORS.onAccent}
                  />
                  <Text style={styles.emptyActionText}>
                    INCLUIR {item.hiddenPastCount}{' '}
                    {item.hiddenPastCount === 1
                      ? 'EVENTO PASADO'
                      : 'EVENTOS PASADOS'}
                  </Text>
                </Pressable>
              )}
            </View>
          );
      }
    },
    [
      handleClearHistory,
      handleApplySuggestionTerm,
      handleRemoveHistoryTerm,
      handleSelectScope,
      handleEnablePast,
      effectiveIncludePast,
      handleOpenArtist,
      toggleArtistStatus,
      handleOpenVenue,
      selectorInput.homeLocation.city,
      handleOpenEvent,
      toggleEventIntent,
      handleOpenRemoteArtist,
      handleRateRemoteArtist,
    ]
  );

  const keyExtractor = useCallback((item: SearchListItem) => item.id, []);

  return (
    <View style={styles.safeArea}>
      {/* Cabecera fija: input industrial 3px + toggle Pasados + UnderlineTabs */}
      <View
        style={[
          styles.stickyHeader,
          { paddingTop: insets.top + SPACING.sm },
        ]}
      >
        <View style={styles.searchBarRow}>
          <View
            style={[
              styles.searchInputWrap,
              inputFocused && styles.searchInputWrapFocused,
            ]}
          >
            <Ionicons
              name="search"
              size={16}
              color={inputFocused ? COLORS.accent : COLORS.textMuted}
            />
            <TextInput
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              onSubmitEditing={() => {
                if (query.trim().length >= 2) {
                  recordHistoryTerm(query);
                }
              }}
              placeholder="Artistas, salas, eventos, ciudades, géneros..."
              placeholderTextColor={COLORS.textMuted}
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
              style={styles.searchInput}
              accessibilityLabel="Buscador global"
            />
            {query.length > 0 && (
              <Pressable
                onPress={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                hitSlop={8}
                accessibilityLabel="Limpiar búsqueda"
                style={({ pressed }) => [pressed && styles.pressed]}
              >
                <Ionicons
                  name="close-circle"
                  size={17}
                  color={COLORS.textMuted}
                />
              </Pressable>
            )}
          </View>

          <Pressable
            onPress={handleToggleIncludePast}
            style={({ pressed }) => [
              styles.pastToggleBtn,
              effectiveIncludePast && styles.pastToggleBtnActive,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: effectiveIncludePast }}
            accessibilityLabel="Incluir eventos pasados"
          >
            <Ionicons
              name="time-outline"
              size={13}
              color={
                effectiveIncludePast ? COLORS.onAccent : COLORS.textSecondary
              }
            />
            <Text
              style={[
                styles.pastToggleText,
                effectiveIncludePast && styles.pastToggleTextActive,
              ]}
              numberOfLines={1}
            >
              {queriedPastYear && !includePast
                ? `${queriedPastYear}`
                : 'PASADOS'}
            </Text>
          </Pressable>
        </View>

        <UnderlineTabs
          tabs={scopeTabs}
          activeKey={scope}
          onChange={handleSelectScope}
          scrollable
        />
      </View>

      {/* Lista virtualizada única de resultados y descubrimiento */}
      <FlatList
        ref={listRef}
        data={listItems}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        scrollEnabled={!isFaderDragging}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
        removeClippedSubviews
        contentContainerStyle={[
          styles.listContent,
          {
            paddingBottom:
              SPACING.xl +
              SPACING.lg +
              (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0),
          },
        ]}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  stickyHeader: {
    backgroundColor: COLORS.background,
  },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.xs,
  },
  searchInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInputWrapFocused: {
    borderColor: COLORS.accent,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: COLORS.textPrimary,
    paddingVertical: 0,
  },
  pastToggleBtn: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    flexShrink: 0,
  },
  pastToggleBtnActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  pastToggleText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    letterSpacing: 0.85,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  pastToggleTextActive: {
    color: COLORS.onAccent,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: SPACING.md,
  },
  zeroBlock: {
    marginBottom: SPACING.lg,
    gap: SPACING.sm,
  },
  zeroBlockHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clearLink: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12,
    letterSpacing: 0.8,
    color: COLORS.textMuted,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  recentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingLeft: 9,
    paddingRight: 7,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  recentChipMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  recentChipText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  tagChip: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  tagChipPersonal: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.borderStrong,
  },
  tagChipText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  tagChipTextPersonal: {
    color: COLORS.textPrimary,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: SPACING.sm,
    marginBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  sectionHeaderLeft: {
    flex: 1,
    gap: 3,
  },
  sectionTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 18,
    lineHeight: 22,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  sectionSubtitle: {
    fontSize: 13.5,
    color: COLORS.textMuted,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  seeAllText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  pastHintBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    marginBottom: SPACING.md,
  },
  pastHintBannerHighlight: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.borderStrong,
  },
  pastHintText: {
    flex: 1,
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  pastHintAction: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    letterSpacing: 0.8,
    color: COLORS.accent,
  },
  artistCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12,
    overflow: 'hidden',
  },
  rowThermalBar: {
    width: LAYOUT.thermalBarWidth,
  },
  cardDimmed: {
    opacity: 0.5,
  },
  artistCardTop: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 11,
  },
  artistInfoCol: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  artistName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20,
    lineHeight: 23,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  artistTags: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  datesMeta: {
    fontSize: 13,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
    marginTop: 1,
  },
  datesMetaEmpty: {
    fontSize: 13,
    color: COLORS.textMuted,
    marginTop: 1,
  },
  venueCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 15,
    paddingVertical: 13,
    marginBottom: 12,
    gap: SPACING.md,
  },
  venueInfo: {
    flex: 1,
    gap: 3,
  },
  venueName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20,
    lineHeight: 23,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
  },
  venueMeta: {
    fontSize: 13.5,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  eventRowAnnotated: {
    gap: 4,
  },
  eventBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 2,
  },
  pastBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.xs,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  pastBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: COLORS.textSecondary,
  },
  passedBadge: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.xs,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  passedBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: COLORS.textMuted,
  },
  mutedBadge: {
    backgroundColor: COLORS.discardFeedbackSoft,
    borderRadius: RADIUS.xs,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  mutedBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: COLORS.discardFeedback,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.xl * 1.3,
    marginTop: SPACING.md,
    gap: SPACING.sm,
  },
  emptyTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17,
    letterSpacing: 0.6,
    color: COLORS.textPrimary,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: SPACING.xs,
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 14,
    height: 36,
  },
  emptyActionText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12.5,
    letterSpacing: 0.85,
    color: COLORS.onAccent,
  },
  pressed: {
    opacity: 0.72,
  },
});
