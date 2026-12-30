export const COLORS = {
  bg: '#0D0F14',
  surface: '#161A22',
  surfaceElevated: '#1E2430',
  surfaceFloating: '#232938',
  surfaceFloatingPlayer: '#202636',
  border: '#283040',
  borderFloating: 'rgba(255, 255, 255, 0.20)',
  text: '#F3F5F9',
  textMuted: '#9AA4B8',
  textSubtle: '#6E788E',
  accent: '#7C5CFF',
  accentSoft: 'rgba(124, 92, 255, 0.16)',
  idol: '#FFB830',
  idolSoft: 'rgba(255, 184, 48, 0.18)',
  love: '#FF4D79',
  loveSoft: 'rgba(255, 77, 121, 0.16)',
  like: '#36C98A',
  likeSoft: 'rgba(54, 201, 138, 0.16)',
  muted: '#E06C75',
  mutedSoft: 'rgba(224, 108, 117, 0.16)',
  going: '#2DD4BF',
  goingSoft: 'rgba(45, 212, 191, 0.16)',
  wouldGo: '#F5B942',
  wouldGoSoft: 'rgba(245, 185, 66, 0.16)',
  passed: '#64748B',
  passedSoft: 'rgba(100, 116, 139, 0.18)',
  spotify: '#1DB954',
  youtube: '#FF3B30',
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
} as const;

export const RADIUS = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

/** Extra bottom clearance for scrollable lists while the floating audio player is active. */
export const FLOATING_AUDIO_PLAYER_CLEARANCE = 76;
