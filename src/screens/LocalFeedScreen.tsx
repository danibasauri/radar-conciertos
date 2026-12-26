import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useMemo } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { useAppState } from '../state/AppStateContext';
import { selectLocalFeed } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import { confirmAction } from '../utils/confirm';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

export const LocalFeedScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const { state, toggleEventIntent, openTuner, resetUserOverrides } = useAppState();

  const localFeed = useMemo(() => selectLocalFeed(state), [state]);

  const handleConfirmReset = () => {
    confirmAction(
      'Reiniciar perfil de gustos',
      'Se borrarán tus artistas guardados, semillas e intenciones y volverás a empezar el onboarding desde cero.',
      'Reiniciar todo',
      () => {
        void resetUserOverrides({ reopenOnboarding: true });
      }
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.title}>Recomendaciones</Text>
          <Text style={styles.subtitle}>
            {state.homeLocation.city} · {localFeed.length} conciertos activos
          </Text>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            onPress={handleConfirmReset}
            style={({ pressed }) => [styles.iconResetBtn, pressed && styles.pressed]}
            accessibilityLabel="Reiniciar perfil de gustos"
          >
            <Ionicons name="refresh-outline" size={18} color={COLORS.textMuted} />
          </Pressable>
          <Pressable
            onPress={openTuner}
            style={({ pressed }) => [styles.tunerBtn, pressed && styles.pressed]}
          >
            <Ionicons name="sparkles" size={14} color="#FFFFFF" />
            <Text style={styles.tunerBtnText}>Afinar perfil</Text>
          </Pressable>
        </View>
      </View>

      <FlatList
        data={localFeed}
        keyExtractor={(item) => item.event.id}
        contentContainerStyle={styles.listContent}
        renderItem={({ item }) => (
          <EventCard
            event={item.event}
            artist={item.artist}
            venue={item.venue}
            distanceKm={item.distanceKm}
            score={item.score}
            breakdown={item.breakdown}
            onPressArtist={(artistId) =>
              navigation.navigate('ArtistDetail', { artistId })
            }
            onPressVenue={(venueId) =>
              navigation.navigate('VenueDetail', { venueId })
            }
            onToggleIntent={toggleEventIntent}
          />
        )}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="radio-outline" size={36} color={COLORS.textSubtle} />
            <Text style={styles.emptyTitle}>Sin conciertos visibles aquí</Text>
            <Text style={styles.emptySubtitle}>
              Afina tu perfil o reinicia tus preferencias para volver a configurar
              tu radar desde cero.
            </Text>
            <View style={styles.emptyActions}>
              <Pressable onPress={openTuner} style={styles.tunerBtn}>
                <Text style={styles.tunerBtnText}>Afinar perfil</Text>
              </Pressable>
              <Pressable onPress={handleConfirmReset} style={styles.resetBtn}>
                <Text style={styles.resetBtnText}>Reiniciar perfil</Text>
              </Pressable>
            </View>
          </View>
        }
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.sm,
  },
  headerLeft: {
    flex: 1,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: COLORS.text,
  },
  subtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  iconResetBtn: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tunerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
  },
  tunerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  listContent: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xl,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 48,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.text,
  },
  emptySubtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  resetBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  resetBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  pressed: {
    opacity: 0.78,
  },
});
