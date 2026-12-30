import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { normalizeTag } from '../../scoring';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type {
  Artist,
  ArtistStatus,
  Event,
  TunerLaunchMode,
  TunerSuggestion,
  Venue,
} from '../../types';
import {
  getArtistEventsSummary,
  type FestivalArtistCandidate,
  type OnboardingFestivalSummary,
  type UpcomingEventsByArtistKey,
} from '../../utils/festivalOnboarding';
import { ArtistPreviewButton } from '../ArtistPreviewControls';
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from '../ArtistQuickActions';
import { FloatingAudioPlayer } from '../FloatingAudioPlayer';
import { BalatroVoteCard } from '../GamificationEffects';
import {
  ArtistEventsDrawer,
  ArtistEventsPill,
  formatSimilarArtistWithStatus,
  getDistinctSimilarArtists,
  type ExpandedArtistContext,
} from './ArtistEventsContext';
import { FestivalArtistList, FestivalGrid } from './FestivalArtistList';
import {
  resolveLiveArtist,
  TARGET_BATCH_SIZE,
  TUNER_MODE_OPTIONS,
  tunerSharedStyles,
  type TunerRecommendation,
} from './tunerShared';

export interface TunerRoundsViewProps {
  scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  mode: TunerLaunchMode | null;
  onSelectMode: (mode: TunerLaunchMode | null) => void;
  recommendation: TunerRecommendation;
  sessionRatedCount: number;
  canReplayTutorial: boolean;
  onReplayTutorial: () => void;
  isGeminiProvider: boolean;
  loadingInitial: boolean;
  loadingMore: boolean;
  hasMoreSuggestions: boolean;
  errorMessage: string | null;
  fallbackNotice?: {
    kind: 'mock' | 'local_after_error';
    message: string;
  } | null;
  suggestions: TunerSuggestion[];
  normalizedToastCount: number;
  explicitDislikedTagSet: Set<string>;
  // Festival mode state
  festivalQuery: string;
  onChangeFestivalQuery: (q: string) => void;
  allFestivals: OnboardingFestivalSummary[];
  filteredFestivals: OnboardingFestivalSummary[];
  exploredLikedFestivalIds: string[];
  activeFestival: OnboardingFestivalSummary | null;
  activeFestivalCandidates: FestivalArtistCandidate[];
  hasMoreFestivalArtists: boolean;
  hideRatedInFestivalMode: boolean;
  onToggleHideRatedInFestivalMode: () => void;
  onOpenFestivalLineup: (festivalId: string, hideRated: boolean) => void;
  onClearActiveFestival: () => void;
  onLoadMoreFestivalArtists: () => void;
  // Catalog & actions
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  eventsById: Record<string, Event>;
  venuesById: Record<string, Venue>;
  todayKey: string;
  upcomingEventsIndex: UpcomingEventsByArtistKey;
  expandedContext: ExpandedArtistContext | null;
  onToggleExpandContext: (next: ExpandedArtistContext | null) => void;
  onToggleQuickArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
  onRateArtist: (artist: Artist, status: ArtistStatus) => void;
  onToggleDislikedStyleTag: (tag: string) => void;
  onRetryBatch: () => void;
  onLoadMoreMode: () => void;
  onFinish: () => void;
}

export const TunerRoundsView: React.FC<TunerRoundsViewProps> = ({
  scrollRef,
  mode,
  onSelectMode,
  recommendation,
  sessionRatedCount,
  canReplayTutorial,
  onReplayTutorial,
  isGeminiProvider,
  loadingInitial,
  loadingMore,
  hasMoreSuggestions,
  errorMessage,
  fallbackNotice,
  suggestions,
  normalizedToastCount,
  explicitDislikedTagSet,
  festivalQuery,
  onChangeFestivalQuery,
  allFestivals,
  filteredFestivals,
  exploredLikedFestivalIds,
  activeFestival,
  activeFestivalCandidates,
  hasMoreFestivalArtists,
  hideRatedInFestivalMode,
  onToggleHideRatedInFestivalMode,
  onOpenFestivalLineup,
  onClearActiveFestival,
  onLoadMoreFestivalArtists,
  artistsById,
  artistIdByNormName,
  eventsById,
  venuesById,
  todayKey,
  upcomingEventsIndex,
  expandedContext,
  onToggleExpandContext,
  onToggleQuickArtist,
  onRateArtist,
  onToggleDislikedStyleTag,
  onRetryBatch,
  onLoadMoreMode,
  onFinish,
}) => {
  const recommendedOption = useMemo(
    () =>
      TUNER_MODE_OPTIONS.find((opt) => opt.id === recommendation.mode) ??
      TUNER_MODE_OPTIONS[0],
    [recommendation.mode]
  );

  const otherOptions = useMemo(
    () => TUNER_MODE_OPTIONS.filter((opt) => opt.id !== recommendedOption.id),
    [recommendedOption.id]
  );

  const roundsSwitcherFestivals = useMemo(() => {
    const exploredSet = new Set(exploredLikedFestivalIds);
    const activeId = activeFestival?.id;
    return [...allFestivals]
      .sort((a, b) => {
        if (a.id === activeId) return -1;
        if (b.id === activeId) return 1;
        const aExp = exploredSet.has(a.id) ? 0 : 1;
        const bExp = exploredSet.has(b.id) ? 0 : 1;
        if (aExp !== bExp) return aExp - bExp;
        return 0;
      })
      .slice(0, 10);
  }, [allFestivals, exploredLikedFestivalIds, activeFestival?.id]);

  const handleEndReached = useCallback(() => {
    if (
      !loadingInitial &&
      !loadingMore &&
      hasMoreSuggestions &&
      !errorMessage
    ) {
      onLoadMoreMode();
    }
  }, [
    loadingInitial,
    loadingMore,
    hasMoreSuggestions,
    errorMessage,
    onLoadMoreMode,
  ]);

  const keyExtractor = useCallback(
    (item: TunerSuggestion) => item.artist.id,
    []
  );

  const renderSuggestionCard = useCallback(
    ({ item }: { item: TunerSuggestion }) => {
      const liveArtist = resolveLiveArtist(
        artistsById,
        artistIdByNormName,
        item.artist
      );
      const currentStatus: ArtistStatus = liveArtist.status;
      const blockTagKey = item.suggestedBlockTag
        ? normalizeTag(item.suggestedBlockTag)
        : '';
      const isTagBlocked =
        Boolean(blockTagKey) && explicitDislikedTagSet.has(blockTagKey);

      const showEventsPill = mode !== 'noise';
      const eventsSummary = showEventsPill
        ? getArtistEventsSummary(
            liveArtist,
            eventsById,
            venuesById,
            todayKey,
            upcomingEventsIndex
          )
        : null;
      const displayTags =
        liveArtist.tags.length > 0 ? liveArtist.tags : item.artist.tags;
      const alreadyMentionedText = [
        item.positiveSignal,
        item.negativeSignal,
        !item.positiveSignal && !item.negativeSignal ? item.reason : undefined,
      ]
        .filter(Boolean)
        .join(' ');
      const extraSimilar = getDistinctSimilarArtists(
        liveArtist.name,
        liveArtist.similarArtists,
        alreadyMentionedText
      );
      const isSimilarExpanded =
        expandedContext?.artistId === liveArtist.id &&
        expandedContext.kind === 'similar';

      return (
        <BalatroVoteCard
          entityId={liveArtist.id}
          status={currentStatus}
          style={[
            styles.suggestionCard,
            mode === 'mixed' && styles.suggestionCardMixed,
            mode === 'noise' && styles.suggestionCardNoise,
            currentStatus === 'idol' && styles.suggestionCardIdol,
            currentStatus === 'love' && styles.suggestionCardLove,
            currentStatus === 'like' && styles.suggestionCardLike,
            currentStatus === 'muted' && styles.suggestionCardMuted,
          ]}
          borderRadius={RADIUS.lg}
          chargeIntensity="card"
        >
          {/* Fila superior unificada: Play + nombre/tags + botones pequeños 👎/👍 a la derecha */}
          <View style={styles.suggestionTopRow}>
            <ArtistPreviewButton artistName={liveArtist.name} size="sm" />
            <View style={styles.suggestionHeaderInfo}>
              <Text style={styles.suggestionName} numberOfLines={1}>
                {liveArtist.name}
              </Text>
              {displayTags.length > 0 && (
                <Text style={styles.suggestionTags} numberOfLines={1}>
                  {displayTags.slice(0, 3).join(' · ')}
                </Text>
              )}
            </View>
            <ArtistQuickActions
              status={currentStatus}
              onToggle={(target) => onToggleQuickArtist(liveArtist, target)}
              variant="icons"
            />
          </View>

          {showEventsPill && eventsSummary && eventsSummary.pillLabel && (
            <View style={styles.suggestionEventsRow}>
              <ArtistEventsPill
                artistId={liveArtist.id}
                eventsSummary={eventsSummary}
                expandedContext={expandedContext}
                onToggleContext={onToggleExpandContext}
              />
            </View>
          )}

          {showEventsPill && eventsSummary && (
            <ArtistEventsDrawer
              artistId={liveArtist.id}
              eventsSummary={eventsSummary}
              expandedContext={expandedContext}
            />
          )}

          {/* Bloque unificado de razones musicales: + en verde, - siempre en rojo, y similares extra desplegables aquí */}
          {(item.positiveSignal ||
            item.negativeSignal ||
            item.reason ||
            extraSimilar.length > 0) && (
            <View style={styles.signalsList}>
              {item.positiveSignal && (
                <View style={styles.signalRow}>
                  <Ionicons name="add-circle" size={14} color={COLORS.like} />
                  <Text style={styles.signalPositiveText}>
                    {item.positiveSignal}
                  </Text>
                </View>
              )}
              {item.negativeSignal && (
                <View style={styles.signalRow}>
                  <Ionicons
                    name="remove-circle"
                    size={14}
                    color={COLORS.muted}
                  />
                  <Text style={styles.signalNegativeText}>
                    {item.negativeSignal}
                  </Text>
                </View>
              )}
              {!item.positiveSignal && !item.negativeSignal && item.reason && (
                <Text style={styles.suggestionReason}>{item.reason}</Text>
              )}

              {extraSimilar.length > 0 && (
                <Pressable
                  onPress={() =>
                    onToggleExpandContext(
                      isSimilarExpanded
                        ? null
                        : { artistId: liveArtist.id, kind: 'similar' }
                    )
                  }
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isSimilarExpanded }}
                  style={({ pressed }) => [
                    styles.moreSimilarToggle,
                    pressed && tunerSharedStyles.pressed,
                  ]}
                >
                  <Ionicons
                    name="git-network-outline"
                    size={12}
                    color={COLORS.textSubtle}
                  />
                  <Text style={styles.moreSimilarToggleText}>
                    {isSimilarExpanded
                      ? 'Ocultar similares'
                      : `+${extraSimilar.length} similares en el grafo`}
                  </Text>
                  <Ionicons
                    name={isSimilarExpanded ? 'chevron-up' : 'chevron-down'}
                    size={12}
                    color={COLORS.textSubtle}
                  />
                </Pressable>
              )}

              {isSimilarExpanded && extraSimilar.length > 0 && (
                <View style={styles.moreSimilarBox}>
                  <Text style={styles.moreSimilarText}>
                    {extraSimilar
                      .map((name) =>
                        formatSimilarArtistWithStatus(
                          name,
                          artistsById,
                          artistIdByNormName
                        )
                      )
                      .join(' · ')}
                  </Text>
                </View>
              )}
            </View>
          )}

          {item.suggestedBlockTag && (mode === 'noise' || mode === 'mixed') && (
            <Pressable
              onPress={() => onToggleDislikedStyleTag(item.suggestedBlockTag!)}
              style={({ pressed }) => [
                styles.blockTagChip,
                isTagBlocked && styles.blockTagChipActive,
                pressed && tunerSharedStyles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: isTagBlocked }}
            >
              <Ionicons
                name={isTagBlocked ? 'checkmark-circle' : 'ban-outline'}
                size={13}
                color={isTagBlocked ? COLORS.muted : COLORS.textMuted}
              />
              <Text
                style={[
                  styles.blockTagChipText,
                  isTagBlocked && styles.blockTagChipTextActive,
                ]}
              >
                {isTagBlocked
                  ? `#${blockTagKey} bloqueado en tu radar`
                  : `Bloquear subgénero #${blockTagKey}`}
              </Text>
            </Pressable>
          )}
        </BalatroVoteCard>
      );
    },
    [
      artistsById,
      artistIdByNormName,
      explicitDislikedTagSet,
      expandedContext,
      eventsById,
      venuesById,
      todayKey,
      upcomingEventsIndex,
      mode,
      onToggleExpandContext,
      onToggleDislikedStyleTag,
      onToggleQuickArtist,
    ]
  );

  // 1. Pantalla inicial de elección antes de lanzar ninguna tanda
  if (mode === null) {
    return (
      <>
        <View style={styles.sheetHandleWrap}>
          <View style={styles.sheetHandle} />
        </View>

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.chooserScrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={tunerSharedStyles.questionTitle}>
            ¿Cómo quieres calibrar hoy?
          </Text>
          <Text style={tunerSharedStyles.sectionDesc}>
            Cada voto se guarda al momento: puedes cambiar entre los 4 modos
            libremente y pulsar Terminar cuando quieras.
          </Text>

          <Text style={tunerSharedStyles.subSectionLabel}>
            Sugerido para tu Radar ahora
          </Text>

          <Pressable
            onPress={() => onSelectMode(recommendedOption.id)}
            style={({ pressed }) => [
              styles.recommendedCard,
              { borderColor: recommendedOption.color },
              pressed && tunerSharedStyles.pressed,
            ]}
            accessibilityRole="button"
          >
            <View style={styles.recommendedTopRow}>
              <View
                style={[
                  styles.modeIconBadge,
                  { backgroundColor: recommendedOption.softBg },
                ]}
              >
                <Ionicons
                  name={recommendedOption.icon}
                  size={18}
                  color={recommendedOption.color}
                />
              </View>
              <View style={styles.recommendedBadgePill}>
                <Ionicons name="sparkles" size={11} color="#EDE7FF" />
                <Text style={styles.recommendedBadgeText}>Recomendado</Text>
              </View>
            </View>

            <Text style={styles.recommendedTitle}>
              {recommendedOption.fullTitle}
            </Text>
            <Text style={styles.recommendedReason}>
              {recommendation.reason}
            </Text>

            <View
              style={[
                styles.recommendedCtaRow,
                { backgroundColor: recommendedOption.color },
              ]}
            >
              <Text
                style={[
                  styles.recommendedCtaText,
                  (recommendedOption.id === 'mixed' ||
                    recommendedOption.id === 'festivals') && {
                    color: '#0E1016',
                  },
                ]}
              >
                Empezar esta tanda
              </Text>
              <Ionicons
                name="arrow-forward"
                size={15}
                color={
                  recommendedOption.id === 'mixed' ||
                  recommendedOption.id === 'festivals'
                    ? '#0E1016'
                    : '#FFFFFF'
                }
              />
            </View>
          </Pressable>

          <Text style={tunerSharedStyles.subSectionLabel}>
            Otras formas de calibrar
          </Text>

          <View style={styles.otherModesList}>
            {otherOptions.map((opt) => (
              <Pressable
                key={opt.id}
                onPress={() => onSelectMode(opt.id)}
                style={({ pressed }) => [
                  styles.modeOptionCard,
                  pressed && tunerSharedStyles.pressed,
                ]}
                accessibilityRole="button"
              >
                <View
                  style={[
                    styles.modeIconBadge,
                    { backgroundColor: opt.softBg },
                  ]}
                >
                  <Ionicons name={opt.icon} size={17} color={opt.color} />
                </View>
                <View style={styles.modeOptionInfo}>
                  <Text style={styles.modeOptionTitle}>{opt.fullTitle}</Text>
                  <Text style={styles.modeOptionDesc}>{opt.description}</Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={COLORS.textSubtle}
                />
              </Pressable>
            ))}
          </View>

          {canReplayTutorial && (
            <Pressable
              onPress={onReplayTutorial}
              style={({ pressed }) => [
                styles.replayTutorialLink,
                pressed && tunerSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="compass-outline"
                size={14}
                color={COLORS.textSubtle}
              />
              <Text style={styles.replayTutorialText}>
                Repetir tutorial guiado por festivales
              </Text>
            </Pressable>
          )}
        </ScrollView>

        <FloatingAudioPlayer insideModal />

        <View style={tunerSharedStyles.footer}>
          <Pressable
            onPress={onFinish}
            style={[tunerSharedStyles.secondaryBtn, styles.fullWidthBtn]}
          >
            <Text style={tunerSharedStyles.secondaryBtnText}>
              Volver al Radar
            </Text>
          </Pressable>
        </View>
      </>
    );
  }

  // 2. Vista activa: 4 selectores prominentes arriba, sin header/títulos redundantes, Terminar claro abajo
  const listHeader =
    normalizedToastCount > 0 || fallbackNotice ? (
      <View style={styles.listHeaderStack}>
        {fallbackNotice && (
          <View
            style={[
              styles.fallbackBanner,
              fallbackNotice.kind === 'mock'
                ? styles.fallbackBannerMock
                : styles.fallbackBannerWarn,
            ]}
          >
            <Ionicons
              name={
                fallbackNotice.kind === 'mock'
                  ? 'flask-outline'
                  : 'cloud-offline-outline'
              }
              size={15}
              color={fallbackNotice.kind === 'mock' ? '#F5B942' : '#FFB4B4'}
            />
            <Text style={styles.fallbackBannerText}>
              {fallbackNotice.message}
            </Text>
            {fallbackNotice.kind === 'local_after_error' && (
              <Pressable
                onPress={onRetryBatch}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.fallbackRetryChip,
                  pressed && tunerSharedStyles.pressed,
                ]}
              >
                <Text style={styles.fallbackRetryText}>Reintentar</Text>
              </Pressable>
            )}
          </View>
        )}
        {normalizedToastCount > 0 && (
          <View style={styles.infoBanner}>
            <Ionicons name="checkmark-circle" size={15} color={COLORS.like} />
            <Text style={styles.infoBannerText}>
              Guardados {normalizedToastCount} artistas de tus semillas como LOVE.
            </Text>
          </View>
        )}
      </View>
    ) : undefined;

  const listFooter = loadingMore ? (
    <View style={styles.infiniteFooterRow}>
      <ActivityIndicator size="small" color={COLORS.accent} />
      <Text style={styles.infiniteFooterText}>Cargando más artistas…</Text>
    </View>
  ) : errorMessage && suggestions.length > 0 ? (
    <Pressable
      onPress={onLoadMoreMode}
      style={({ pressed }) => [
        styles.infiniteFooterBtn,
        pressed && tunerSharedStyles.pressed,
      ]}
    >
      <Ionicons name="refresh" size={14} color={COLORS.muted} />
      <Text style={styles.infiniteErrorText}>
        No se pudieron cargar más · Reintentar
      </Text>
    </Pressable>
  ) : !hasMoreSuggestions ? (
    <View style={styles.infiniteFooterRow}>
      <Ionicons
        name="checkmark-done-outline"
        size={14}
        color={COLORS.textSubtle}
      />
      <Text style={styles.infiniteFooterText}>
        Has visto todos los candidatos de este modo ({suggestions.length})
      </Text>
    </View>
  ) : (
    <Pressable
      onPress={onLoadMoreMode}
      style={({ pressed }) => [
        styles.infiniteFooterBtn,
        pressed && tunerSharedStyles.pressed,
      ]}
    >
      <Ionicons name="chevron-down-circle-outline" size={15} color="#D8CEFF" />
      <Text style={styles.infiniteLoadHintText}>
        Desliza o toca para cargar más (+{TARGET_BATCH_SIZE})
      </Text>
    </Pressable>
  );

  const finishLabel =
    sessionRatedCount > 0
      ? `Terminar · ${sessionRatedCount} ${
          sessionRatedCount === 1 ? 'guardado' : 'guardados'
        }`
      : 'Terminar';

  return (
    <>
      {/* 4 selectores prominentes arriba para saltar libremente entre modos */}
      <View style={styles.modeBarWrap}>
        <View style={styles.sheetHandle} />
        <View style={styles.modeBar}>
          {TUNER_MODE_OPTIONS.map((opt) => {
            const active = mode === opt.id;
            return (
              <Pressable
                key={opt.id}
                onPress={() => onSelectMode(opt.id)}
                style={({ pressed }) => [
                  styles.modeTab,
                  active && {
                    backgroundColor: opt.softBg,
                    borderColor: opt.color,
                  },
                  pressed && tunerSharedStyles.pressed,
                ]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Ionicons
                  name={opt.icon}
                  size={16}
                  color={active ? opt.color : COLORS.textMuted}
                />
                <Text
                  style={[
                    styles.modeTabText,
                    active && { color: opt.color, fontWeight: '800' },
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

      {mode === 'festivals' ? (
        activeFestival ? (
          <FestivalArtistList
            listKey={activeFestival.id}
            activeFestivalId={activeFestival.id}
            switcherFestivals={roundsSwitcherFestivals}
            exploredIds={exploredLikedFestivalIds}
            candidates={activeFestivalCandidates}
            hasMore={hasMoreFestivalArtists}
            variant="rounds"
            artistsById={artistsById}
            artistIdByNormName={artistIdByNormName}
            onSelectFestival={(id) =>
              onOpenFestivalLineup(id, hideRatedInFestivalMode)
            }
            onOpenAllFestivals={onClearActiveFestival}
            onToggleArtist={onToggleQuickArtist}
            onLoadMore={onLoadMoreFestivalArtists}
            hideRated={hideRatedInFestivalMode}
            onToggleHideRated={onToggleHideRatedInFestivalMode}
          />
        ) : (
          <ScrollView
            ref={scrollRef}
            contentContainerStyle={styles.feedScrollContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={tunerSharedStyles.searchBar}>
              <Ionicons name="search" size={16} color={COLORS.textSubtle} />
              <TextInput
                value={festivalQuery}
                onChangeText={onChangeFestivalQuery}
                placeholder="Buscar festival, ciudad o escena..."
                placeholderTextColor={COLORS.textSubtle}
                style={tunerSharedStyles.searchInput}
                autoCorrect={false}
              />
              {festivalQuery.length > 0 && (
                <Pressable
                  onPress={() => onChangeFestivalQuery('')}
                  hitSlop={6}
                >
                  <Ionicons
                    name="close-circle"
                    size={16}
                    color={COLORS.textSubtle}
                  />
                </Pressable>
              )}
            </View>

            <FestivalGrid
              festivals={filteredFestivals}
              exploredIds={exploredLikedFestivalIds}
              onSelectFestival={(id) =>
                onOpenFestivalLineup(id, hideRatedInFestivalMode)
              }
              tone="positive"
            />
          </ScrollView>
        )
      ) : loadingInitial ? (
        <View style={styles.centeredBody}>
          <ActivityIndicator color={COLORS.accent} size="large" />
          <Text style={tunerSharedStyles.loadingText}>
            {isGeminiProvider
              ? mode === 'mixed'
                ? 'Buscando artistas con señales mixtas y fronteras...'
                : mode === 'noise'
                ? 'Detectando posibles descartes para limpiar tu radar...'
                : 'Buscando artistas nuevos afines a tu perfil...'
              : 'Cargando tanda...'}
          </Text>
        </View>
      ) : errorMessage && suggestions.length === 0 ? (
        <View style={styles.centeredBody}>
          <View style={styles.errorBox}>
            <Ionicons
              name="alert-circle-outline"
              size={32}
              color={COLORS.muted}
            />
            <Text style={styles.errorTitle}>No se pudo cargar esta tanda</Text>
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Pressable onPress={onRetryBatch} style={styles.retryBtn}>
              <Ionicons name="refresh" size={15} color="#FFFFFF" />
              <Text style={styles.retryBtnText}>Reintentar</Text>
            </Pressable>
          </View>
        </View>
      ) : suggestions.length === 0 ? (
        <View style={styles.centeredBody}>
          <Ionicons
            name="checkmark-done-circle-outline"
            size={36}
            color={COLORS.like}
          />
          <Text style={tunerSharedStyles.loadingText}>
            No quedan más candidatos nuevos en este modo por ahora.
          </Text>
          <Text style={tunerSharedStyles.loadingSubtext}>
            Cambia a otra pestaña arriba o pulsa Terminar para ver tu Radar.
          </Text>
        </View>
      ) : (
        <FlatList
          key={mode}
          style={styles.list}
          contentContainerStyle={styles.feedScrollContent}
          data={suggestions}
          keyExtractor={keyExtractor}
          renderItem={renderSuggestionCard}
          ListHeaderComponent={listHeader}
          ListFooterComponent={listFooter}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={7}
        />
      )}

      <FloatingAudioPlayer insideModal />

      <View style={tunerSharedStyles.footer}>
        <Pressable
          onPress={onFinish}
          style={({ pressed }) => [
            tunerSharedStyles.primaryBtn,
            pressed && tunerSharedStyles.pressed,
          ]}
        >
          <Ionicons name="checkmark-circle" size={17} color="#FFFFFF" />
          <Text style={tunerSharedStyles.primaryBtnText}>{finishLabel}</Text>
        </Pressable>
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  sheetHandleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 6,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.border,
    alignSelf: 'center',
  },
  chooserScrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xl,
  },
  feedScrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xl,
  },
  centeredBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  fullWidthBtn: {
    flex: 1,
  },
  recommendedCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    padding: SPACING.md,
    marginBottom: SPACING.lg,
    gap: 10,
  },
  recommendedTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modeIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  recommendedBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  recommendedBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#EDE7FF',
  },
  recommendedTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.text,
  },
  recommendedReason: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 19,
  },
  recommendedCtaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    marginTop: 2,
  },
  recommendedCtaText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  otherModesList: {
    gap: 9,
  },
  modeOptionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 12,
  },
  modeOptionInfo: {
    flex: 1,
    gap: 3,
  },
  modeOptionTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  modeOptionDesc: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 17,
  },
  replayTutorialLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: SPACING.lg,
    paddingVertical: 10,
  },
  replayTutorialText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  modeBarWrap: {
    paddingTop: 10,
    paddingBottom: SPACING.sm,
    paddingHorizontal: SPACING.md,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  modeBar: {
    flexDirection: 'row',
    gap: 7,
  },
  modeTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  modeTabText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  listHeaderStack: {
    gap: SPACING.xs,
    marginBottom: SPACING.md,
  },
  fallbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
  },
  fallbackBannerMock: {
    backgroundColor: 'rgba(245, 185, 66, 0.12)',
    borderColor: 'rgba(245, 185, 66, 0.42)',
  },
  fallbackBannerWarn: {
    backgroundColor: 'rgba(224, 108, 117, 0.14)',
    borderColor: 'rgba(224, 108, 117, 0.45)',
  },
  fallbackBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.text,
    lineHeight: 16,
  },
  fallbackRetryChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  fallbackRetryText: {
    fontSize: 11,
    fontWeight: '800',
    color: COLORS.text,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.likeSoft,
    borderColor: COLORS.like,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.like,
  },
  errorBox: {
    width: '100%',
    padding: SPACING.xl,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.muted,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
  },
  errorText: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: SPACING.xs,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  retryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  suggestionCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 12,
    gap: 10,
  },
  suggestionCardMixed: {
    borderColor: 'rgba(245, 185, 66, 0.35)',
  },
  suggestionCardNoise: {
    borderColor: 'rgba(224, 108, 117, 0.35)',
  },
  suggestionCardIdol: {
    borderColor: 'rgba(255, 184, 48, 0.7)',
    backgroundColor: 'rgba(255, 184, 48, 0.09)',
  },
  suggestionCardLove: {
    borderColor: 'rgba(255, 77, 121, 0.55)',
    backgroundColor: 'rgba(255, 77, 121, 0.07)',
  },
  suggestionCardLike: {
    borderColor: 'rgba(94, 211, 146, 0.45)',
    backgroundColor: 'rgba(94, 211, 146, 0.06)',
  },
  suggestionCardMuted: {
    borderColor: 'rgba(224, 108, 117, 0.45)',
    opacity: 0.78,
  },
  suggestionTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  suggestionEventsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  suggestionHeaderInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  suggestionNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  suggestionName: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
    flexShrink: 1,
  },
  suggestionTags: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
  suggestionReason: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 17.5,
  },
  signalsList: {
    gap: 4,
  },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  signalPositiveText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.like,
    fontWeight: '600',
  },
  signalNegativeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.muted,
    fontWeight: '600',
  },
  moreSimilarToggle: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingTop: 2,
  },
  moreSimilarToggleText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  moreSimilarBox: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 2,
  },
  moreSimilarText: {
    fontSize: 11.5,
    lineHeight: 16.5,
    color: COLORS.textMuted,
  },
  blockTagChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  blockTagChipActive: {
    backgroundColor: COLORS.mutedSoft,
    borderColor: COLORS.muted,
  },
  blockTagChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  blockTagChipTextActive: {
    color: COLORS.muted,
    fontWeight: '700',
  },
  infiniteFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  infiniteFooterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  infiniteFooterText: {
    fontSize: 12.5,
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  infiniteLoadHintText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  infiniteErrorText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.muted,
  },
});
