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
import { COLORS, RADIUS, SPACING } from '../../theme';
import type {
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

export interface ProfileSettingsTabProps {
  isSandboxProfile: boolean;
  radarPreferences: RadarPreferences;
  homeCity: string;
  locationSource: 'gps' | 'fallback';
  exportingDebug: boolean;
  debugStatusMessage: string | null;
  lastDebugJson: string | null;
  exportingBackup: boolean;
  backupStatusMessage: string | null;
  lastBackupJson: string | null;
  backupCountsLabel: string;
  exportingPositiveArtists: boolean;
  positiveArtistsStatusMessage: string | null;
  lastPositiveArtistsText: string | null;
  feedGeneratedAt: string | null;
  feedStatus: FeedStatusSnapshot;
  onSwitchProfileSlot: (
    slot: ProfileSlot,
    options?: { openOnboardingIfEmpty?: boolean }
  ) => Promise<void>;
  onChangeRadarPreferences: (patch: Partial<RadarPreferences>) => void;
  onRefreshLocation: () => Promise<void>;
  onExportProfileBackup: () => Promise<void>;
  onOpenBackupJsonModal: () => void;
  onExportPositiveArtists: () => Promise<void>;
  onOpenPositiveArtistsModal: () => void;
  onOpenRestoreBackupModal: () => void;
  onExportDebugJson: () => Promise<void>;
  onClearPreviewCache: () => Promise<void>;
  onOpenDebugModal: () => void;
  onConfirmReset: () => void;
}

export const ProfileSettingsTab: React.FC<ProfileSettingsTabProps> = ({
  isSandboxProfile,
  radarPreferences,
  homeCity,
  locationSource,
  exportingDebug,
  debugStatusMessage,
  lastDebugJson,
  exportingBackup,
  backupStatusMessage,
  lastBackupJson,
  backupCountsLabel,
  exportingPositiveArtists,
  positiveArtistsStatusMessage,
  lastPositiveArtistsText,
  feedGeneratedAt,
  feedStatus,
  onSwitchProfileSlot,
  onChangeRadarPreferences,
  onRefreshLocation,
  onExportProfileBackup,
  onOpenBackupJsonModal,
  onExportPositiveArtists,
  onOpenPositiveArtistsModal,
  onOpenRestoreBackupModal,
  onExportDebugJson,
  onClearPreviewCache,
  onOpenDebugModal,
  onConfirmReset,
}) => {
  const feedbackPrefs = useFeedbackPreferences();
  const locationLoading = useLocationLoading();
  const versionInfo = useMemo(() => getAppRuntimeVersionInfo(), []);
  const [checkingOta, setCheckingOta] = useState(false);
  const [otaStatusMessage, setOtaStatusMessage] = useState<string | null>(null);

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
  const tunerModeIsWarn =
    versionInfo.tunerMode === 'proxy_missing_token' ||
    versionInfo.tunerMode === 'mock';

  return (
    <>
      {/* 1. Perfiles en este móvil (Principal / Pruebas) */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons name="flask-outline" size={16} color={COLORS.wouldGo} />
            <Text style={profileSharedStyles.sectionTitle}>
              Perfiles en este dispositivo
            </Text>
          </View>
        </View>

        <View style={styles.settingsCard}>
          <Text style={styles.settingsDesc}>
            Alterna entre tu perfil real y un perfil de pruebas totalmente
            aislado para probar el tutorial desde cero sin tocar tus gustos.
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
                name="person"
                size={15}
                color={!isSandboxProfile ? '#D8CEFF' : COLORS.textMuted}
              />
              <Text
                style={[
                  styles.profileSlotTitle,
                  !isSandboxProfile && styles.profileSlotTitleActive,
                ]}
              >
                Principal
              </Text>
              <Text style={styles.profileSlotSub}>Tu radar real</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void onSwitchProfileSlot('sandbox', {
                  openOnboardingIfEmpty: true,
                });
              }}
              style={({ pressed }) => [
                styles.profileSlotBtn,
                isSandboxProfile && styles.profileSlotBtnSandbox,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="flask"
                size={15}
                color={isSandboxProfile ? COLORS.wouldGo : COLORS.textMuted}
              />
              <Text
                style={[
                  styles.profileSlotTitle,
                  isSandboxProfile && { color: COLORS.wouldGo },
                ]}
              >
                Pruebas
              </Text>
              <Text style={styles.profileSlotSub}>Sandbox aislado</Text>
            </Pressable>
          </View>

          {isSandboxProfile && (
            <Pressable
              onPress={onConfirmReset}
              style={({ pressed }) => [
                styles.sandboxResetBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons name="refresh" size={14} color={COLORS.wouldGo} />
              <Text style={styles.sandboxResetBtnText}>
                Vaciar pruebas y lanzar tutorial desde 0
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* 2. Preferencias del algoritmo del Radar */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons name="options-outline" size={16} color={COLORS.accent} />
            <Text style={profileSharedStyles.sectionTitle}>
              Preferencias del Radar
            </Text>
          </View>
        </View>

        <View style={styles.settingsCard}>
          <PreferenceSelectorGroup
            label="Movilidad / viajes"
            hint="Ajusta cuánto penaliza el esfuerzo de viaje en el ranking (independiente del filtro de anillos)"
            options={MOBILITY_OPTIONS}
            value={radarPreferences.mobility}
            onChange={(mobility) => onChangeRadarPreferences({ mobility })}
          />
          <PreferenceSelectorGroup
            label="Entre semana"
            hint="Disponibilidad de domingo tarde a miércoles"
            options={WEEKDAY_OPTIONS}
            value={radarPreferences.weekdays}
            onChange={(weekdays) => onChangeRadarPreferences({ weekdays })}
          />
          <PreferenceSelectorGroup
            label="Nivel de descubrimiento"
            hint="Peso de artistas nuevos vs. conocidos"
            options={DISCOVERY_OPTIONS}
            value={radarPreferences.discovery}
            onChange={(discovery) => onChangeRadarPreferences({ discovery })}
          />
          <PreferenceSelectorGroup
            label="Formato preferido"
            hint="Equilibrio entre salas, festivales y sesiones club"
            options={FORMAT_OPTIONS}
            value={radarPreferences.format}
            onChange={(format) => onChangeRadarPreferences({ format })}
          />
        </View>
      </View>

      {/* 3. Ubicación y vibración */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons name="location-outline" size={16} color={COLORS.going} />
            <Text style={profileSharedStyles.sectionTitle}>
              Ubicación y tacto
            </Text>
          </View>
        </View>

        <View style={styles.locationCard}>
          <View style={styles.locationInfo}>
            <Ionicons
              name={locationSource === 'gps' ? 'navigate' : 'location-outline'}
              size={16}
              color={locationSource === 'gps' ? COLORS.going : COLORS.textMuted}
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
              <>
                <Ionicons
                  name="locate-outline"
                  size={14}
                  color={COLORS.accent}
                />
                <Text style={styles.locationBtnText}>Actualizar</Text>
              </>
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
            styles.prefChip,
            feedbackPrefs.hapticsEnabled && styles.prefChipActive,
            pressed && profileSharedStyles.pressed,
          ]}
          accessibilityRole="switch"
          accessibilityState={{ checked: feedbackPrefs.hapticsEnabled }}
        >
          <Ionicons
            name="phone-portrait-outline"
            size={14}
            color={
              feedbackPrefs.hapticsEnabled ? '#D8CEFF' : COLORS.textSubtle
            }
          />
          <Text
            style={[
              styles.prefChipText,
              feedbackPrefs.hapticsEnabled && styles.prefChipTextActive,
            ]}
          >
            Vibración táctil:{' '}
            {feedbackPrefs.hapticsEnabled ? 'Activada' : 'Desactivada'}
          </Text>
        </Pressable>
      </View>

      {/* 4. Copia de seguridad del perfil */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons
              name="cloud-download-outline"
              size={16}
              color={COLORS.going}
            />
            <Text style={profileSharedStyles.sectionTitle}>
              Copia de seguridad del perfil
            </Text>
          </View>
        </View>

        <View style={styles.debugCard}>
          <Text style={styles.debugDesc}>
            Guarda o restaura tus gustos ({backupCountsLabel}), preferencias y
            el historial de eventos a los que fuiste o marcaste para no
            perderlos si cambias de móvil.
          </Text>

          <View style={styles.debugActionsRow}>
            <Pressable
              onPress={() => {
                void onExportProfileBackup();
              }}
              disabled={exportingBackup}
              style={({ pressed }) => [
                styles.debugPrimaryBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              {exportingBackup ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="download-outline" size={15} color="#FFFFFF" />
              )}
              <Text style={styles.debugPrimaryText}>
                {exportingBackup ? 'Guardando...' : 'Guardar copia'}
              </Text>
            </Pressable>

            <Pressable
              onPress={onOpenRestoreBackupModal}
              style={({ pressed }) => [
                styles.debugSecondaryBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="refresh-circle-outline"
                size={15}
                color={COLORS.text}
              />
              <Text style={styles.debugSecondaryText}>Restaurar</Text>
            </Pressable>
          </View>

          {backupStatusMessage && (
            <Text style={styles.debugStatusText}>{backupStatusMessage}</Text>
          )}

          {lastBackupJson && (
            <Pressable
              onPress={onOpenBackupJsonModal}
              style={({ pressed }) => [
                styles.debugViewBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="document-text-outline"
                size={14}
                color={COLORS.accent}
              />
              <Text style={styles.debugViewBtnText}>
                Ver / copiar backup JSON en pantalla
              </Text>
            </Pressable>
          )}

          <Pressable
            onPress={() => {
              void onExportPositiveArtists();
            }}
            disabled={exportingPositiveArtists}
            style={({ pressed }) => [
              styles.debugSecondaryBtn,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            {exportingPositiveArtists ? (
              <ActivityIndicator size="small" color={COLORS.text} />
            ) : (
              <Ionicons name="list-outline" size={15} color={COLORS.like} />
            )}
            <Text style={styles.debugSecondaryText}>
              {exportingPositiveArtists
                ? 'Generando lista...'
                : 'Exportar artistas positivos (texto)'}
            </Text>
          </Pressable>

          {positiveArtistsStatusMessage && (
            <Text style={styles.debugStatusText}>
              {positiveArtistsStatusMessage}
            </Text>
          )}

          {lastPositiveArtistsText && (
            <Pressable
              onPress={onOpenPositiveArtistsModal}
              style={({ pressed }) => [
                styles.debugViewBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="copy-outline"
                size={14}
                color={COLORS.accent}
              />
              <Text style={styles.debugViewBtnText}>
                Ver / copiar lista de artistas en pantalla
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* 5. Diagnóstico y reinicio */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons
              name="code-slash-outline"
              size={16}
              color={COLORS.textMuted}
            />
            <Text style={profileSharedStyles.sectionTitle}>
              Diagnóstico y datos
            </Text>
          </View>
        </View>

        <View style={styles.debugCard}>
          <Text style={styles.debugDesc}>
            Exporta en JSON tus puntuaciones por día, pesos actuales y resumen
            de gustos para analizar el algoritmo.
          </Text>

          <View style={styles.debugActionsRow}>
            <Pressable
              onPress={() => {
                void onExportDebugJson();
              }}
              disabled={exportingDebug}
              style={({ pressed }) => [
                styles.debugPrimaryBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              {exportingDebug ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="share-outline" size={15} color="#FFFFFF" />
              )}
              <Text style={styles.debugPrimaryText}>
                {exportingDebug ? 'Exportando...' : 'Exportar JSON'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void onClearPreviewCache();
              }}
              style={({ pressed }) => [
                styles.debugSecondaryBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="musical-notes-outline"
                size={14}
                color={COLORS.textMuted}
              />
              <Text style={styles.debugSecondaryText}>Reset previews</Text>
            </Pressable>
          </View>

          {debugStatusMessage && (
            <Text style={styles.debugStatusText}>{debugStatusMessage}</Text>
          )}

          {lastDebugJson && (
            <Pressable
              onPress={onOpenDebugModal}
              style={({ pressed }) => [
                styles.debugViewBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="document-text-outline"
                size={14}
                color={COLORS.accent}
              />
              <Text style={styles.debugViewBtnText}>
                Ver / copiar JSON en pantalla
              </Text>
            </Pressable>
          )}

          <Pressable
            onPress={onConfirmReset}
            style={({ pressed }) => [
              styles.dangerResetBtn,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            <Ionicons name="trash-outline" size={14} color={COLORS.muted} />
            <Text style={styles.dangerResetText}>
              {isSandboxProfile
                ? 'Reiniciar perfil de pruebas'
                : 'Reiniciar perfil principal desde cero'}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 6. Versión, OTA y estado del motor */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons
              name="information-circle-outline"
              size={16}
              color={COLORS.textMuted}
            />
            <Text style={profileSharedStyles.sectionTitle}>
              Versión y estado
            </Text>
          </View>
        </View>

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
                ? ` · OTA ${versionInfo.updateIdShort}${otaDateLabel ? ` (${otaDateLabel})` : ''}`
                : ' · OTA'}
            </Text>
          </View>
          <View style={styles.versionRow}>
            <Text style={styles.versionLabel}>Motor IA</Text>
            <Text
              style={[
                styles.versionValue,
                tunerModeIsWarn && styles.versionValueWarn,
              ]}
            >
              {tunerModeLabel}
            </Text>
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
                styles.debugSecondaryBtn,
                styles.otaCheckBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              {checkingOta ? (
                <ActivityIndicator size="small" color={COLORS.text} />
              ) : (
                <Ionicons
                  name="cloud-download-outline"
                  size={15}
                  color={COLORS.accent}
                />
              )}
              <Text style={styles.debugSecondaryText}>
                {checkingOta
                  ? 'Comprobando OTA...'
                  : 'Buscar actualización OTA ahora'}
              </Text>
            </Pressable>
          )}

          {otaStatusMessage && (
            <Text style={styles.debugStatusText}>{otaStatusMessage}</Text>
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
                styles.prefOptionPill,
                active && styles.prefOptionPillActive,
                pressed && profileSharedStyles.pressed,
              ]}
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
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.md,
  },
  settingsDesc: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  profileSlotRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  profileSlotBtn: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  profileSlotBtnActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  profileSlotBtnSandbox: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: COLORS.wouldGo,
  },
  profileSlotTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  profileSlotTitleActive: {
    color: '#EDE7FF',
  },
  profileSlotSub: {
    fontSize: 11,
    color: COLORS.textSubtle,
  },
  sandboxResetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.wouldGoSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 185, 66, 0.5)',
  },
  sandboxResetBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  prefGroup: {
    gap: 4,
  },
  prefGroupLabel: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  prefGroupHint: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
    marginBottom: 4,
  },
  prefOptionsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  prefOptionPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  prefOptionPillActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  prefOptionText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  prefOptionTextActive: {
    color: '#EDE7FF',
    fontWeight: '700',
  },
  locationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    gap: SPACING.sm,
  },
  locationInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  locationTextCol: {
    flex: 1,
    gap: 1,
  },
  locationTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  locationMeta: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  locationBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  locationBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  prefChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  prefChipActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: 'rgba(139, 108, 255, 0.5)',
  },
  prefChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  prefChipTextActive: {
    color: '#EDE7FF',
    fontWeight: '700',
  },
  debugCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  debugDesc: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  debugActionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  debugPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  debugPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  debugSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  debugSecondaryText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  debugStatusText: {
    fontSize: 12,
    color: COLORS.going,
    lineHeight: 17,
  },
  debugViewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accentSoft,
  },
  debugViewBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  dangerResetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 4,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.mutedSoft,
    borderWidth: 1,
    borderColor: 'rgba(224, 108, 117, 0.4)',
  },
  dangerResetText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.muted,
  },
  versionCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: 8,
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  versionLabel: {
    fontSize: 12,
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  versionValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: 12,
    color: COLORS.text,
    fontWeight: '700',
  },
  versionValueWarn: {
    color: '#F5B942',
  },
  otaCheckBtn: {
    marginTop: 4,
  },
});
