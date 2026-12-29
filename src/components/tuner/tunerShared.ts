import type { Ionicons } from '@expo/vector-icons';
import { StyleSheet } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type { Artist, TunerLaunchMode } from '../../types';

export type TunerPhase = 'onboarding' | 'rounds';
export type OnboardingStage =
  | 'pick_liked'
  | 'rate_liked'
  | 'pick_opposite'
  | 'rate_opposite'
  | 'final_check';

export interface TunerModeOption {
  id: TunerLaunchMode;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  softBg: string;
}

export const TUNER_MODE_OPTIONS: TunerModeOption[] = [
  {
    id: 'affinity',
    label: 'Afinidad',
    icon: 'sparkles',
    color: COLORS.accent,
    softBg: COLORS.accentSoft,
  },
  {
    id: 'mixed',
    label: 'En duda',
    icon: 'git-compare-outline',
    color: COLORS.wouldGo,
    softBg: COLORS.wouldGoSoft,
  },
  {
    id: 'noise',
    label: 'Limpiar',
    icon: 'ban-outline',
    color: COLORS.muted,
    softBg: COLORS.mutedSoft,
  },
  {
    id: 'festivals',
    label: 'Festis',
    icon: 'musical-notes-outline',
    color: COLORS.going,
    softBg: COLORS.goingSoft,
  },
];

export const TARGET_BATCH_SIZE = 6;
export const MIN_INSTANT_CATALOG_BATCH = 3;
export const FESTIVAL_INITIAL_ARTISTS = 16;
export const FESTIVAL_MORE_STEP = 12;

export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function resolveLiveArtist(
  artistsById: Record<string, Artist>,
  artistIdByNormName: ReadonlyMap<string, string>,
  fallback: Artist
): Artist {
  if (artistsById[fallback.id]) {
    return artistsById[fallback.id];
  }
  const target = normalizeName(fallback.name);
  const mappedId = target ? artistIdByNormName.get(target) : undefined;
  return (mappedId ? artistsById[mappedId] : undefined) ?? fallback;
}

export const tunerSharedStyles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.xl,
  },
  questionTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 24,
    marginBottom: 6,
  },
  sectionHeading: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 4,
  },
  sectionDesc: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 18.5,
    marginBottom: SPACING.md,
  },
  subSectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: SPACING.sm,
    marginTop: SPACING.xs,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    height: 42,
    marginBottom: SPACING.md,
  },
  searchInput: {
    flex: 1,
    color: COLORS.text,
    fontSize: 14,
  },
  compactList: {
    gap: 8,
  },
  loadMoreBtn: {
    marginTop: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  loadMoreBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  loadingBox: {
    paddingVertical: 56,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  loadingText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  loadingSubtext: {
    color: COLORS.textSubtle,
    fontSize: 12,
    textAlign: 'center',
  },
  footer: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  secondaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  primaryBtn: {
    flex: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnDisabled: {
    opacity: 0.45,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.78,
  },
});
