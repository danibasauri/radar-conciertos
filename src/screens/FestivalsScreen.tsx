import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useMemo } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FestivalCard } from '../components/FestivalCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { useAppState } from '../state/AppStateContext';
import { selectRankedFestivals } from '../state/selectors';
import { COLORS, SPACING } from '../theme';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

export const FestivalsScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const { state } = useAppState();

  const rankedFestivals = useMemo(() => selectRankedFestivals(state), [state]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.title}>Festivales</Text>
        <Text style={styles.subtitle}>
          Puntuación: love +{state.scoringWeights.festivalLove} · like +
          {state.scoringWeights.festivalLike} · sugerido +
          {state.scoringWeights.festivalSuggested}
        </Text>
      </View>

      <FlatList
        data={rankedFestivals}
        keyExtractor={(item) => item.festival.id}
        contentContainerStyle={styles.listContent}
        renderItem={({ item }) => (
          <FestivalCard
            scored={item}
            onPressArtist={(artistId) =>
              navigation.navigate('ArtistDetail', { artistId })
            }
          />
        )}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  header: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: 3,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: COLORS.text,
  },
  subtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  listContent: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xl,
  },
});
