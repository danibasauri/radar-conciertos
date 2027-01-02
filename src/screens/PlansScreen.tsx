import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getBundledPastFestivalSeries } from '../data/pastFestivals';
import type { RootStackParamList } from '../navigation/navigationService';
import {
  useAppActions,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import {
  selectAttendedEvents,
  selectInterestedEvents,
  selectPassedEvents,
} from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  SPACING,
  TYPOGRAPHY,
} from '../theme';
import { useTodayDateKey } from '../utils/useTodayDateKey';
import { ProfileEventsTab } from './profile/ProfileEventsTab';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

/**
 * Dedicated `PLANES` bottom-tab screen housing upcoming `VOY` events,
 * past `FUI` events, and the festival archive (reusing existing selectors & state).
 */
export const PlansScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const audioPlayerActive = useIsAudioPreviewActive();
  const { toggleArtistStatus, toggleEventIntent } = useAppActions();
  const selectorInput = useScoringSelectorInput({ pauseWhileTunerOpen: true });
  const todayKey = useTodayDateKey();

  const interestedEvents = useMemo(
    () => selectInterestedEvents(selectorInput, todayKey),
    [selectorInput, todayKey]
  );
  const attendedEvents = useMemo(
    () => selectAttendedEvents(selectorInput),
    [selectorInput]
  );
  const passedEvents = useMemo(
    () => selectPassedEvents(selectorInput),
    [selectorInput]
  );
  const festivalArchiveSeries = useMemo(
    () => getBundledPastFestivalSeries(),
    []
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

  const listBottomPadding =
    SPACING.lg + (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0);

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + SPACING.sm }]}>
        <Text style={styles.title}>PLANES</Text>
      </View>

      <ProfileEventsTab
        interestedEvents={interestedEvents}
        attendedEvents={attendedEvents}
        passedEvents={passedEvents}
        festivalArchiveSeries={festivalArchiveSeries}
        eventsById={selectorInput.eventsById}
        homeCity={selectorInput.homeLocation.city}
        bottomPadding={listBottomPadding}
        onOpenEvent={handleOpenEvent}
        onOpenArtist={handleOpenArtist}
        onToggleArtistStatus={toggleArtistStatus}
        onToggleEventIntent={toggleEventIntent}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.xs,
    backgroundColor: COLORS.background,
  },
  title: {
    ...TYPOGRAPHY.screenTitle,
    color: COLORS.textPrimary,
    letterSpacing: 1.0,
  },
});
