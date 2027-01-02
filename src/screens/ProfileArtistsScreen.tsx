import { Ionicons } from '@expo/vector-icons';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ProfileStackParamList } from '../navigation/navigationService';
import {
  useAppActions,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
} from '../theme';
import type { Artist } from '../types';
import { ProfileArtistsTab } from './profile/ProfileArtistsTab';
import { profileSharedStyles } from './profile/profileSharedStyles';

type ArtistsRoute = RouteProp<ProfileStackParamList, 'ProfileArtists'>;
type NavProp = NativeStackNavigationProp<ProfileStackParamList>;

/**
 * Full-screen native stack drill-down for the user's rated artists, launched directly
 * from the 4 signal counters (`OBSESIÓN / ME FLIPA / ME VA / OFF`) in `Tu Retrato Musical`.
 */
export const ProfileArtistsScreen: React.FC = () => {
  const route = useRoute<ArtistsRoute>();
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const audioPlayerActive = useIsAudioPreviewActive();
  const { toggleArtistStatus } = useAppActions();
  const selectorInput = useScoringSelectorInput({ pauseWhileTunerOpen: true });

  const artistBuckets = useMemo(() => {
    const idol: Artist[] = [];
    const love: Artist[] = [];
    const like: Artist[] = [];
    const muted: Artist[] = [];
    if (selectorInput.ratedArtistIds) {
      for (const id of selectorInput.ratedArtistIds) {
        const artist = selectorInput.artistsById[id];
        if (!artist) continue;
        if (artist.status === 'idol') idol.push(artist);
        else if (artist.status === 'love') love.push(artist);
        else if (artist.status === 'like') like.push(artist);
        else if (artist.status === 'muted') muted.push(artist);
      }
    } else {
      for (const artist of Object.values(selectorInput.artistsById)) {
        if (artist.status === 'idol') idol.push(artist);
        else if (artist.status === 'love') love.push(artist);
        else if (artist.status === 'like') like.push(artist);
        else if (artist.status === 'muted') muted.push(artist);
      }
    }
    idol.sort((a, b) => a.name.localeCompare(b.name));
    love.sort((a, b) => a.name.localeCompare(b.name));
    like.sort((a, b) => a.name.localeCompare(b.name));
    muted.sort((a, b) => a.name.localeCompare(b.name));
    return { idol, love, like, muted };
  }, [selectorInput.artistsById, selectorInput.ratedArtistIds]);

  const totalArtistsCount =
    artistBuckets.idol.length +
    artistBuckets.love.length +
    artistBuckets.like.length +
    artistBuckets.muted.length;

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      navigation.navigate('ArtistDetail', { artistId });
    },
    [navigation]
  );

  const listBottomPadding =
    SPACING.lg + (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0);

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + SPACING.sm }]}>
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={10}
          style={({ pressed }) => [
            styles.backBtn,
            pressed && profileSharedStyles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Volver a Perfil"
        >
          <Ionicons name="chevron-back" size={20} color={COLORS.textPrimary} />
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>
          MIS ARTISTAS
        </Text>
        <Text style={styles.headerCount}>{totalArtistsCount}</Text>
      </View>

      <ProfileArtistsTab
        artistBuckets={artistBuckets}
        artistsById={selectorInput.artistsById}
        initialTab={route.params?.initialTab}
        bottomPadding={listBottomPadding}
        onOpenArtist={handleOpenArtist}
        onToggleArtistStatus={toggleArtistStatus}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 24,
    lineHeight: 28,
    letterSpacing: 0.7,
    color: COLORS.textPrimary,
  },
  headerCount: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
});
