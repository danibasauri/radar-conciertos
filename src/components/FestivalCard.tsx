import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { Artist, ScoredFestival } from '../types';
import { openExternalUrl } from '../utils/deepLinks';
import { formatFestivalDates } from '../utils/format';

interface FestivalCardProps {
  scored: ScoredFestival;
  onPressArtist: (artistId: string) => void;
}

export const FestivalCard: React.FC<FestivalCardProps> = ({
  scored,
  onPressArtist,
}) => {
  const { festival, score, loveArtists, likeArtists, suggestedArtists, otherArtists } =
    scored;
  const hasMatches = loveArtists.length > 0 || likeArtists.length > 0;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerInfo}>
          <Text style={styles.title}>{festival.name}</Text>
          <Text style={styles.subtitle}>
            {festival.city}, {festival.country} ·{' '}
            {formatFestivalDates(festival.startDate, festival.endDate)}
          </Text>
        </View>
        <View style={styles.scoreBadge}>
          <Text style={styles.scoreNumber}>{score}</Text>
          <Text style={styles.scoreUnit}>pts</Text>
        </View>
      </View>

      {/* Coincidencias arriba */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>
          Tus coincidencias ({loveArtists.length} love · {likeArtists.length} like)
        </Text>
        {hasMatches ? (
          <View style={styles.chipWrap}>
            {loveArtists.map((artist) => (
              <ArtistChip
                key={artist.id}
                artist={artist}
                variant="love"
                onPress={onPressArtist}
              />
            ))}
            {likeArtists.map((artist) => (
              <ArtistChip
                key={artist.id}
                artist={artist}
                variant="like"
                onPress={onPressArtist}
              />
            ))}
          </View>
        ) : (
          <Text style={styles.emptyMatches}>
            Sin coincidencias love/like todavía en este cartel.
          </Text>
        )}
      </View>

      {/* Sugeridos y resto del cartel */}
      {(suggestedArtists.length > 0 || otherArtists.length > 0) && (
        <View style={styles.section}>
          <Text style={styles.sectionTitleMuted}>También en cartel</Text>
          <View style={styles.chipWrap}>
            {suggestedArtists.map((artist) => (
              <ArtistChip
                key={artist.id}
                artist={artist}
                variant="suggested"
                onPress={onPressArtist}
              />
            ))}
            {otherArtists.map((artist) => (
              <ArtistChip
                key={artist.id}
                artist={artist}
                variant="other"
                onPress={onPressArtist}
              />
            ))}
          </View>
        </View>
      )}

      {festival.url && (
        <Pressable
          onPress={() => openExternalUrl(festival.url!)}
          style={({ pressed }) => [styles.linkRow, pressed && styles.pressed]}
        >
          <Ionicons name="open-outline" size={14} color={COLORS.accent} />
          <Text style={styles.linkText}>Web oficial del festival</Text>
        </Pressable>
      )}
    </View>
  );
};

interface ArtistChipProps {
  artist: Artist;
  variant: 'love' | 'like' | 'suggested' | 'other';
  onPress: (artistId: string) => void;
}

const ArtistChip: React.FC<ArtistChipProps> = ({ artist, variant, onPress }) => {
  const palette = {
    love: { bg: COLORS.loveSoft, border: COLORS.love, text: COLORS.love },
    like: { bg: COLORS.likeSoft, border: COLORS.like, text: COLORS.like },
    suggested: {
      bg: COLORS.accentSoft,
      border: COLORS.accent,
      text: '#C7B8FF',
    },
    other: {
      bg: COLORS.surfaceElevated,
      border: COLORS.border,
      text: COLORS.textMuted,
    },
  }[variant];

  return (
    <Pressable
      onPress={() => onPress(artist.id)}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: palette.bg, borderColor: palette.border },
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.chipText, { color: palette.text }]}>{artist.name}</Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    marginBottom: SPACING.md,
    gap: SPACING.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  headerInfo: {
    flex: 1,
    gap: 4,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: COLORS.text,
  },
  subtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  scoreBadge: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 6,
    alignItems: 'center',
    minWidth: 56,
  },
  scoreNumber: {
    fontSize: 18,
    fontWeight: '800',
    color: '#D8CEFF',
  },
  scoreUnit: {
    fontSize: 10,
    color: '#B5A3FF',
    marginTop: -2,
  },
  section: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  sectionTitleMuted: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  emptyMatches: {
    fontSize: 13,
    color: COLORS.textSubtle,
    fontStyle: 'italic',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 4,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.accent,
  },
  pressed: {
    opacity: 0.75,
  },
});
