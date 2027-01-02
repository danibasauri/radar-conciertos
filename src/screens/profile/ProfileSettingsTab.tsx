import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  useLocationLoading,
  type FeedStatusSnapshot,
} from '../../state/AppStateContext';
import {
  setSignalFaderSettings,
  useSignalFaderSettings,
  type FaderActivationSpeed,
  type FaderHapticMode,
  type FaderHapticStrength,
  type FaderPlacement,
  type FaderStepPreset,
  type FaderVisualStyle,
  type SignalIconStyle,
} from '../../state/faderSettings';
import {
  setAffinityPaletteId,
  useAffinityPaletteId,
} from '../../state/paletteState';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from '../../components/RatingControls';
import {
  AFFINITY_PALETTE_LIST,
  COLORS,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
} from '../../theme';
import type {
  ArtistStatus,
  DiscoveryPreference,
  FormatPreference,
  MobilityPreference,
  ProfileSlot,
  RadarPreferences,
  WeekdayPreference,
} from '../../types';
import {
  checkAndApplyOtaUpdate,
  formatShortTimestamp,
  getAppRuntimeVersionInfo,
} from '../../utils/appVersion';
import {
  setFeedbackPreferences,
  triggerInteractionFeedback,
  useFeedbackPreferences,
} from '../../utils/feedback';
import { profileSharedStyles } from './profileSharedStyles';

const MOBILITY_OPTIONS: Array<{ id: MobilityPreference; label: string }> = [
  { id: 'local_only', label: 'Solo mi zona' },
  { id: 'regional', label: 'Escapadas' },
  { id: 'traveler', label: 'Viajero' },
];

const WEEKDAY_OPTIONS: Array<{ id: WeekdayPreference; label: string }> = [
  { id: 'weekend_only', label: 'Solo finde' },
  { id: 'balanced', label: 'Equilibrado' },
  { id: 'any_day', label: 'Cualquier día' },
];

const DISCOVERY_OPTIONS: Array<{ id: DiscoveryPreference; label: string }> = [
  { id: 'safe', label: 'Tiro seguro' },
  { id: 'balanced', label: 'Equilibrado' },
  { id: 'explorer', label: 'Explorador' },
];

const FORMAT_OPTIONS: Array<{ id: FormatPreference; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'concerts_festivals', label: 'Salas / festis' },
  { id: 'club_friendly', label: 'Pro club' },
];

const FADER_STEP_OPTIONS: Array<{ id: FaderStepPreset; label: string }> = [
  { id: 'short', label: 'Corto (24 px)' },
  { id: 'medium', label: 'Medio (34 px)' },
  { id: 'long', label: 'Largo (46 px)' },
];

const FADER_HAPTIC_MODE_OPTIONS: Array<{ id: FaderHapticMode; label: string }> = [
  { id: 'notches', label: 'Dial + muescas' },
  { id: 'clack_only', label: 'Solo saltos' },
  { id: 'off', label: 'Silencio' },
];

const FADER_HAPTIC_STRENGTH_OPTIONS: Array<{
  id: FaderHapticStrength;
  label: string;
}> = [
  { id: 'subtle', label: 'Suave' },
  { id: 'balanced', label: 'Progresiva' },
  { id: 'strong', label: 'Intensa' },
];

const FADER_ACTIVATION_OPTIONS: Array<{
  id: FaderActivationSpeed;
  label: string;
}> = [
  { id: 'instant', label: 'Rápida (95 ms)' },
  { id: 'balanced', label: 'Pausada (155 ms)' },
];

const FADER_ICON_STYLE_OPTIONS: Array<{
  id: SignalIconStyle;
  label: string;
}> = [
  { id: 'vu-uniform', label: 'Vúmetro (V-A)' },
  { id: 'vu-pyramid', label: 'Ampli (V-B)' },
  { id: 'column-meter', label: 'Columna (V-D)' },
];

const FADER_VISUAL_STYLE_OPTIONS: Array<{
  id: FaderVisualStyle;
  label: string;
}> = [
  { id: 'panel', label: 'Panel 5 filas (S1)' },
  { id: 'drum', label: 'Tambor dial (S2)' },
];

const FADER_PLACEMENT_OPTIONS: Array<{
  id: FaderPlacement;
  label: string;
}> = [
  { id: 'center', label: 'HUD centrado' },
  { id: 'side', label: 'Lateral al dedo' },
];

export interface ProfileSettingsTabProps {
  isSandboxProfile: boolean;
  radarPreferences: RadarPreferences;
  homeCity: string;
  locationSource: 'gps' | 'fallback';
  previewCacheStatusMessage: string | null;
  feedGeneratedAt: string | null;
  feedStatus: FeedStatusSnapshot;
  onSwitchProfileSlot: (
    slot: ProfileSlot,
    options?: { openOnboardingIfEmpty?: boolean }
  ) => Promise<void>;
  onChangeRadarPreferences: (patch: Partial<RadarPreferences>) => void;
  onRefreshLocation: () => Promise<void>;
  onClearPreviewCache: () => Promise<void>;
  onConfirmReset: () => void;
}

export const ProfileSettingsTab: React.FC<ProfileSettingsTabProps> = ({
  isSandboxProfile,
  radarPreferences,
  homeCity,
  locationSource,
  previewCacheStatusMessage,
  feedGeneratedAt,
  feedStatus,
  onSwitchProfileSlot,
  onChangeRadarPreferences,
  onRefreshLocation,
  onClearPreviewCache,
  onConfirmReset,
}) => {
  const feedbackPrefs = useFeedbackPreferences();
  const faderSettings = useSignalFaderSettings();
  const activePaletteId = useAffinityPaletteId();
  const locationLoading = useLocationLoading();
  const versionInfo = useMemo(() => getAppRuntimeVersionInfo(), []);
  const [checkingOta, setCheckingOta] = useState(false);
  const [otaStatusMessage, setOtaStatusMessage] = useState<string | null>(null);
  const [testFaderStatus, setTestFaderStatus] =
    useState<ArtistStatus>('neutral');

  const handleToggleTestFader = useCallback(
    (target: ToggleableArtistStatus) => {
      setTestFaderStatus((prev) => (prev === target ? 'neutral' : target));
    },
    []
  );

  const handleCheckOtaUpdate = useCallback(async () => {
    if (checkingOta) return;
    setCheckingOta(true);
    setOtaStatusMessage('Comprobando actualizaciones OTA…');
    try {
      const res = await checkAndApplyOtaUpdate((msg) =>
        setOtaStatusMessage(msg)
      );
      setOtaStatusMessage(res.message);
    } finally {
      setCheckingOta(false);
    }
  }, [checkingOta]);

  const feedDateLabel = formatShortTimestamp(feedGeneratedAt) ?? 'Sin fecha';
  const feedOriginLabel =
    feedStatus.origin === 'remote'
      ? 'Remoto'
      : feedStatus.origin === 'offline_cache'
      ? 'Caché offline'
      : 'Demo (sin red)';
  const otaDateLabel = formatShortTimestamp(versionInfo.updateCreatedAt);
  const tunerModeLabel =
    versionInfo.tunerMode === 'proxy_ready'
      ? 'Proxy Cloudflare (activo)'
      : versionInfo.tunerMode === 'proxy_missing_token'
      ? 'Proxy Cloudflare (falta token)'
      : versionInfo.tunerMode === 'direct_dev'
      ? 'Gemini directo (dev)'
      : 'Modo demo (Mock)';

  return (
    <>
      {/* 1. Preferencias del algoritmo del Radar */}
      <View style={profileSharedStyles.section}>
        <Text style={profileSharedStyles.sectionTitle}>
          PREFERENCIAS DEL RADAR
        </Text>

        <View style={styles.settingsCard}>
          <PreferenceSelectorGroup
            label="MOVILIDAD Y VIAJES"
            hint="Ajusta cuánto penaliza el esfuerzo de viaje en el ranking"
            options={MOBILITY_OPTIONS}
            value={radarPreferences.mobility}
            onChange={(mobility) => onChangeRadarPreferences({ mobility })}
          />
          <PreferenceSelectorGroup
            label="ENTRE SEMANA"
            hint="Disponibilidad de domingo tarde a miércoles"
            options={WEEKDAY_OPTIONS}
            value={radarPreferences.weekdays}
            onChange={(weekdays) => onChangeRadarPreferences({ weekdays })}
          />
          <PreferenceSelectorGroup
            label="NIVEL DE DESCUBRIMIENTO"
            hint="Peso de artistas nuevos frente a conocidos"
            options={DISCOVERY_OPTIONS}
            value={radarPreferences.discovery}
            onChange={(discovery) => onChangeRadarPreferences({ discovery })}
          />
          <PreferenceSelectorGroup
            label="FORMATO PREFERIDO"
            hint="Equilibrio entre salas, festivales y sesiones club"
            options={FORMAT_OPTIONS}
            value={radarPreferences.format}
            onChange={(format) => onChangeRadarPreferences({ format })}
          />
        </View>
      </View>

      {/* 1.5. Paleta de afinidad (5 escalas con cambio en vivo) */}
      <View style={profileSharedStyles.section}>
        <Text style={profileSharedStyles.sectionTitle}>PALETA DE COLOR</Text>

        <View style={styles.settingsCard}>
          <Text style={styles.settingsDesc}>
            Escala unificada para valoraciones de artistas, afinidad de eventos y
            mapa de calor del calendario.
          </Text>

          <View style={styles.paletteList}>
            {AFFINITY_PALETTE_LIST.map((pal) => {
              const active = pal.id === activePaletteId;
              return (
                <Pressable
                  key={pal.id}
                  onPress={() => {
                    setAffinityPaletteId(pal.id);
                    triggerInteractionFeedback('like');
                  }}
                  style={({ pressed }) => [
                    styles.paletteRow,
                    active && styles.paletteRowActive,
                    pressed && profileSharedStyles.pressed,
                  ]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`Paleta ${pal.label}: ${pal.description}`}
                >
                  <View style={styles.paletteInfo}>
                    <View style={styles.paletteNameRow}>
                      <Text
                        style={[
                          styles.paletteName,
                          active && styles.paletteNameActive,
                        ]}
                      >
                        {pal.label.toUpperCase()}
                      </Text>
                      {active && (
                        <Ionicons
                          name="checkmark"
                          size={14}
                          color={COLORS.accent}
                        />
                      )}
                    </View>
                    <Text style={styles.paletteDesc} numberOfLines={1}>
                      {pal.description}
                    </Text>
                  </View>

                  <View style={styles.paletteSwatches}>
                    <View
                      style={[
                        styles.paletteSwatch,
                        { backgroundColor: pal.thermal.neutral.solid },
                      ]}
                    />
                    <View
                      style={[
                        styles.paletteSwatch,
                        { backgroundColor: pal.thermal.warm.solid },
                      ]}
                    />
                    <View
                      style={[
                        styles.paletteSwatch,
                        { backgroundColor: pal.thermal.hot.solid },
                      ]}
                    />
                    <View
                      style={[
                        styles.paletteSwatch,
                        { backgroundColor: pal.thermal.peak.solid },
                      ]}
                    />
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {/* 2. Ubicación y tacto */}
      <View style={profileSharedStyles.section}>
        <Text style={profileSharedStyles.sectionTitle}>UBICACIÓN Y TACTO</Text>

        <View style={styles.locationCard}>
          <View style={styles.locationInfo}>
            <Ionicons
              name={locationSource === 'gps' ? 'navigate' : 'location-outline'}
              size={16}
              color={
                locationSource === 'gps'
                  ? COLORS.textPrimary
                  : COLORS.textMuted
              }
            />
            <View style={styles.locationTextCol}>
              <Text style={styles.locationTitle} numberOfLines={1}>
                {homeCity}
              </Text>
              <Text style={styles.locationMeta}>
                {locationSource === 'gps'
                  ? 'Ubicación GPS activa'
                  : 'Ubicación por defecto (Basauri)'}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => {
              void onRefreshLocation();
            }}
            disabled={locationLoading}
            style={({ pressed }) => [
              styles.locationBtn,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            {locationLoading ? (
              <ActivityIndicator size="small" color={COLORS.accent} />
            ) : (
              <Text style={styles.locationBtnText}>ACTUALIZAR</Text>
            )}
          </Pressable>
        </View>

        <Pressable
          onPress={() => {
            const next = !feedbackPrefs.hapticsEnabled;
            setFeedbackPreferences({ hapticsEnabled: next });
            if (next) {
              triggerInteractionFeedback('like');
            }
          }}
          style={({ pressed }) => [
            styles.toggleRow,
            pressed && profileSharedStyles.pressed,
          ]}
          accessibilityRole="switch"
          accessibilityState={{ checked: feedbackPrefs.hapticsEnabled }}
        >
          <View style={styles.toggleRowLeft}>
            <Ionicons
              name="phone-portrait-outline"
              size={15}
              color={COLORS.textSecondary}
            />
            <Text style={styles.toggleRowLabel}>Vibración táctil</Text>
          </View>
          <View
            style={[
              styles.toggleStateTag,
              feedbackPrefs.hapticsEnabled && styles.toggleStateTagActive,
            ]}
          >
            <Text
              style={[
                styles.toggleStateText,
                feedbackPrefs.hapticsEnabled && styles.toggleStateTextActive,
              ]}
            >
              {feedbackPrefs.hapticsEnabled ? 'ACTIVA' : 'OFF'}
            </Text>
          </View>
        </Pressable>

        {/* Calibración en vivo del Mando de Señal (Fader Vertical) */}
        <View style={styles.settingsCard}>
          <Text style={styles.settingsDesc}>
            Ajusta el icono vertical, el estilo del fader, el recorrido y la
            respuesta háptica para probar sensaciones distintas.
          </Text>

          <PreferenceSelectorGroup
            label="ICONO DE SEÑAL VERTICAL"
            hint="Forma de los 3 LEDs verticales (neutro en negro carbón)"
            options={FADER_ICON_STYLE_OPTIONS}
            value={faderSettings.iconStyle}
            onChange={(iconStyle) => setSignalFaderSettings({ iconStyle })}
          />

          <PreferenceSelectorGroup
            label="ESTILO DEL FADER"
            hint="Tambor o 5 filas al deslizar (con 2 toques siempre abre las 5 filas)"
            options={FADER_VISUAL_STYLE_OPTIONS}
            value={faderSettings.visualStyle}
            onChange={(visualStyle) => setSignalFaderSettings({ visualStyle })}
          />

          <PreferenceSelectorGroup
            label="POSICIÓN EN PANTALLA"
            hint="HUD centrado (zurdos y diestros sin tapar) o anclado junto al dedo"
            options={FADER_PLACEMENT_OPTIONS}
            value={faderSettings.placement}
            onChange={(placement) => setSignalFaderSettings({ placement })}
          />

          <PreferenceSelectorGroup
            label="RECORRIDO POR SALTO"
            hint="Píxeles verticales necesarios para pasar al siguiente nivel"
            options={FADER_STEP_OPTIONS}
            value={faderSettings.stepPreset}
            onChange={(stepPreset) => setSignalFaderSettings({ stepPreset })}
          />

          <PreferenceSelectorGroup
            label="TEXTURA HÁPTICA"
            hint="Clack solo en cada nivel o micro-muescas intermedias tipo dial"
            options={FADER_HAPTIC_MODE_OPTIONS}
            value={faderSettings.hapticMode}
            onChange={(hapticMode) => setSignalFaderSettings({ hapticMode })}
          />

          <PreferenceSelectorGroup
            label="INTENSIDAD DE CLICKS"
            hint="Fuerza progresiva desde OFF / Neutro hasta Obsesión (+3)"
            options={FADER_HAPTIC_STRENGTH_OPTIONS}
            value={faderSettings.hapticStrength}
            onChange={(hapticStrength) =>
              setSignalFaderSettings({ hapticStrength })
            }
          />

          <PreferenceSelectorGroup
            label="ACTIVACIÓN AL MANTENER"
            hint="Pausa en listas para no chocar con el scroll (0 ms en el reproductor)"
            options={FADER_ACTIVATION_OPTIONS}
            value={faderSettings.activationSpeed}
            onChange={(activationSpeed) =>
              setSignalFaderSettings({ activationSpeed })
            }
          />

          <View style={styles.faderSandboxCard}>
            <View style={styles.faderSandboxInfo}>
              <Text style={styles.faderSandboxTitle}>ZONA DE PRUEBA</Text>
              <Text style={styles.faderSandboxHint}>
                Mantén pulsado y desliza arriba/abajo (o toca) en las barras →
              </Text>
            </View>
            <RatingControls
              status={testFaderStatus}
              onToggle={handleToggleTestFader}
              artistName="Artista de prueba"
            />
          </View>
        </View>
      </View>

      {/* 3. Perfiles en este dispositivo (Principal / Pruebas) */}
      <View style={profileSharedStyles.section}>
        <Text style={profileSharedStyles.sectionTitle}>
          PERFILES EN ESTE DISPOSITIVO
        </Text>

        <View style={styles.settingsCard}>
          <Text style={styles.settingsDesc}>
            Alterna entre tu perfil real y un perfil de pruebas aislado para
            probar el tutorial desde cero sin tocar tus gustos.
          </Text>

          <View style={styles.profileSlotRow}>
            <Pressable
              onPress={() => {
                void onSwitchProfileSlot('main', {
                  openOnboardingIfEmpty: false,
                });
              }}
              style={({ pressed }) => [
                styles.profileSlotBtn,
                !isSandboxProfile && styles.profileSlotBtnActive,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="person-outline"
                size={15}
                color={!isSandboxProfile ? COLORS.onAccent : COLORS.textMuted}
              />
              <Text
                style={[
                  styles.profileSlotTitle,
                  !isSandboxProfile && styles.profileSlotTitleActive,
                ]}
              >
                PRINCIPAL
              </Text>
              <Text
                style={[
                  styles.profileSlotSub,
                  !isSandboxProfile && styles.profileSlotSubActive,
                ]}
              >
                Tu radar real
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void onSwitchProfileSlot('sandbox', {
                  openOnboardingIfEmpty: true,
                });
              }}
              style={({ pressed }) => [
                styles.profileSlotBtn,
                isSandboxProfile && styles.profileSlotBtnActive,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="flask-outline"
                size={15}
                color={isSandboxProfile ? COLORS.onAccent : COLORS.textMuted}
              />
              <Text
                style={[
                  styles.profileSlotTitle,
                  isSandboxProfile && styles.profileSlotTitleActive,
                ]}
              >
                PRUEBAS
              </Text>
              <Text
                style={[
                  styles.profileSlotSub,
                  isSandboxProfile && styles.profileSlotSubActive,
                ]}
              >
                Sandbox aislado
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* 4. Mantenimiento y reinicio */}
      <View style={profileSharedStyles.section}>
        <Text style={profileSharedStyles.sectionTitle}>MANTENIMIENTO</Text>

        <View style={styles.settingsCard}>
          <Pressable
            onPress={() => {
              void onClearPreviewCache();
            }}
            style={({ pressed }) => [
              styles.secondaryActionBtn,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            <Ionicons
              name="musical-notes-outline"
              size={14}
              color={COLORS.textPrimary}
            />
            <Text style={styles.secondaryActionText}>
              LIMPIAR CACHÉ DE PREVIEWS
            </Text>
          </Pressable>

          {previewCacheStatusMessage && (
            <Text style={styles.statusText}>{previewCacheStatusMessage}</Text>
          )}

          <Pressable
            onPress={onConfirmReset}
            style={({ pressed }) => [
              styles.dangerResetBtn,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            <Ionicons
              name="trash-outline"
              size={14}
              color={COLORS.discardFeedback}
            />
            <Text style={styles.dangerResetText}>
              {isSandboxProfile
                ? 'REINICIAR PERFIL DE PRUEBAS'
                : 'REINICIAR PERFIL DESDE CERO'}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 5. Versión, OTA y estado */}
      <View style={profileSharedStyles.section}>
        <Text style={profileSharedStyles.sectionTitle}>VERSIÓN Y ESTADO</Text>

        <View style={styles.versionCard}>
          <View style={styles.versionRow}>
            <Text style={styles.versionLabel}>App / JS</Text>
            <Text style={styles.versionValue}>
              v{versionInfo.appVersion} · {versionInfo.jsReleaseTag}
            </Text>
          </View>
          <View style={styles.versionRow}>
            <Text style={styles.versionLabel}>Canal / OTA</Text>
            <Text style={styles.versionValue} numberOfLines={1}>
              {versionInfo.channel}
              {versionInfo.isEmbeddedLaunch
                ? ' · APK base'
                : versionInfo.updateIdShort
                ? ` · OTA ${versionInfo.updateIdShort}${
                    otaDateLabel ? ` (${otaDateLabel})` : ''
                  }`
                : ' · OTA'}
            </Text>
          </View>
          <View style={styles.versionRow}>
            <Text style={styles.versionLabel}>Motor IA</Text>
            <Text style={styles.versionValue}>{tunerModeLabel}</Text>
          </View>
          <View style={styles.versionRow}>
            <Text style={styles.versionLabel}>Catálogo</Text>
            <Text style={styles.versionValue}>
              {feedOriginLabel} · {feedDateLabel}
            </Text>
          </View>

          {versionInfo.otaCheckSupported && (
            <Pressable
              onPress={() => {
                void handleCheckOtaUpdate();
              }}
              disabled={checkingOta}
              style={({ pressed }) => [
                styles.secondaryActionBtn,
                styles.otaCheckBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              {checkingOta ? (
                <ActivityIndicator size="small" color={COLORS.accent} />
              ) : (
                <Ionicons
                  name="cloud-download-outline"
                  size={14}
                  color={COLORS.textPrimary}
                />
              )}
              <Text style={styles.secondaryActionText}>
                {checkingOta
                  ? 'COMPROBANDO OTA…'
                  : 'BUSCAR ACTUALIZACIÓN OTA'}
              </Text>
            </Pressable>
          )}

          {otaStatusMessage && (
            <Text style={styles.statusText}>{otaStatusMessage}</Text>
          )}
        </View>
      </View>
    </>
  );
};

interface PreferenceSelectorGroupProps<T extends string> {
  label: string;
  hint: string;
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}

function PreferenceSelectorGroup<T extends string>({
  label,
  hint,
  options,
  value,
  onChange,
}: PreferenceSelectorGroupProps<T>) {
  return (
    <View style={styles.prefGroup}>
      <Text style={styles.prefGroupLabel}>{label}</Text>
      <Text style={styles.prefGroupHint}>{hint}</Text>
      <View style={styles.prefOptionsRow}>
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => onChange(opt.id)}
              style={({ pressed }) => [
                styles.prefOptionBtn,
                active && styles.prefOptionBtnActive,
                pressed && profileSharedStyles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text
                style={[
                  styles.prefOptionText,
                  active && styles.prefOptionTextActive,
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
  );
}

const styles = StyleSheet.create({
  settingsCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: SPACING.lg,
  },
  settingsDesc: {
    fontSize: 14,
    color: COLORS.textSecondary,
    lineHeight: 20,
  },
  faderSandboxCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  faderSandboxInfo: {
    flex: 1,
    gap: 2,
  },
  faderSandboxTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
  },
  faderSandboxHint: {
    fontSize: 12.5,
    lineHeight: 17,
    color: COLORS.textMuted,
  },
  profileSlotRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  profileSlotBtn: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  profileSlotBtnActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  profileSlotTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
  },
  profileSlotTitleActive: {
    color: COLORS.onAccent,
  },
  profileSlotSub: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  profileSlotSubActive: {
    color: COLORS.onAccent,
    opacity: 0.72,
  },
  prefGroup: {
    gap: 5,
  },
  prefGroupLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 14,
    letterSpacing: 0.85,
    color: COLORS.textPrimary,
  },
  prefGroupHint: {
    fontSize: 13,
    color: COLORS.textMuted,
    marginBottom: 3,
  },
  prefOptionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  prefOptionBtn: {
    flex: 1,
    height: 38,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prefOptionBtnActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  prefOptionText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  prefOptionTextActive: {
    color: COLORS.onAccent,
    fontWeight: '700',
  },
  locationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
  },
  locationInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minWidth: 0,
  },
  locationTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  locationTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16.5,
    color: COLORS.textPrimary,
  },
  locationMeta: {
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
  locationBtn: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locationBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    letterSpacing: 0.85,
    color: COLORS.textPrimary,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
  },
  toggleRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toggleRowLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  toggleStateTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  toggleStateTagActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  toggleStateText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11,
    letterSpacing: 0.8,
    color: COLORS.textMuted,
  },
  toggleStateTextActive: {
    color: COLORS.onAccent,
  },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 42,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 14,
  },
  secondaryActionText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
  },
  dangerResetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 42,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.discardFeedbackSoft,
    borderWidth: 1,
    borderColor: COLORS.discardFeedback,
    paddingHorizontal: 14,
  },
  dangerResetText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14,
    letterSpacing: 0.9,
    color: COLORS.discardFeedback,
  },
  statusText: {
    fontSize: 13.5,
    color: COLORS.textSecondary,
    lineHeight: 19,
  },
  versionCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: 10,
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  versionLabel: {
    fontSize: 13.5,
    color: COLORS.textMuted,
  },
  versionValue: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textPrimary,
    flexShrink: 1,
    textAlign: 'right',
    ...TABULAR_NUMS,
  },
  otaCheckBtn: {
    marginTop: 4,
  },
  paletteList: {
    gap: 8,
  },
  paletteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  paletteRowActive: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.accent,
  },
  paletteInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  paletteNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  paletteName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15.5,
    letterSpacing: 0.8,
    color: COLORS.textSecondary,
  },
  paletteNameActive: {
    color: COLORS.textPrimary,
  },
  paletteDesc: {
    fontSize: 12.5,
    color: COLORS.textMuted,
  },
  paletteSwatches: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  paletteSwatch: {
    width: 14,
    height: 18,
    borderRadius: RADIUS.xs,
  },
});
