import { MOCK_TUNER_BATCHES } from '../../data/mockTunerBatches';
import type {
  TunerBatch,
  TunerMode,
  TunerRequest,
  TunerSuggestion,
} from '../../types';
import type { TunerProvider } from '../contracts';

const MOCK_MIXED_SUGGESTIONS: TunerSuggestion[] = [
  {
    artist: {
      id: 'a-mock-mixed-turnstile',
      name: 'Turnstile',
      status: 'neutral',
      source: 'manual',
      tags: ['post-hardcore', 'punk', 'alternative'],
    },
    reason: 'Frontera entre directo guitarrero y hardcore intenso',
    positiveSignal: 'Energía de directo y cruce indie/punk',
    negativeSignal: 'Raíz hardcore más agresiva de lo habitual',
    contextBadge: 'Frontera Mock',
    suggestedBlockTag: 'post-hardcore',
    origin: 'ai',
  },
  {
    artist: {
      id: 'a-mock-mixed-peggy-gou',
      name: 'Peggy Gou',
      status: 'neutral',
      source: 'manual',
      tags: ['house', 'club', 'mainstream-dance'],
    },
    reason: 'Clubbing accesible entre underground y gran festival',
    positiveSignal: 'Escena house y festivales europeos',
    negativeSignal: 'Enfoque mucho más mainstream/masivo',
    contextBadge: 'Frontera Mock',
    suggestedBlockTag: 'mainstream-dance',
    origin: 'ai',
  },
  {
    artist: {
      id: 'a-mock-mixed-king-gizzard',
      name: 'King Gizzard & The Lizard Wizard',
      status: 'neutral',
      source: 'manual',
      tags: ['psychedelic-rock', 'garage-rock', 'thrash-metal'],
    },
    reason: 'Psicodelia de directo que a veces salta al metal',
    positiveSignal: 'Banda de culto en directo y psicodelia',
    negativeSignal: 'Giras con discos de thrash metal',
    contextBadge: 'Frontera Mock',
    suggestedBlockTag: 'thrash-metal',
    origin: 'ai',
  },
  {
    artist: {
      id: 'a-mock-mixed-charlotte-de-witte',
      name: 'Charlotte de Witte',
      status: 'neutral',
      source: 'manual',
      tags: ['acid-techno', 'hard-techno', 'rave'],
    },
    reason: 'Techno de gran formato cerca del hard-techno',
    positiveSignal: 'Electrónica de club contundente',
    negativeSignal: 'Muy cerca del hard-techno / rave duro',
    contextBadge: 'Frontera Mock',
    suggestedBlockTag: 'hard-techno',
    origin: 'ai',
  },
];

const MOCK_NOISE_SUGGESTIONS: TunerSuggestion[] = [
  {
    artist: {
      id: 'a-mock-noise-tributo-queen',
      name: 'God Save The Queen (Tributo)',
      status: 'neutral',
      source: 'manual',
      tags: ['tributo', 'classic-rock'],
    },
    reason: 'Banda tributo frecuente en recintos locales',
    negativeSignal: 'Formato tributo habitual en agendas locales',
    contextBadge: 'Descarte Mock',
    suggestedBlockTag: 'tributo',
    origin: 'ai',
  },
  {
    artist: {
      id: 'a-mock-noise-daniele-silvestri-verbena',
      name: 'Orquesta Panorama',
      status: 'neutral',
      source: 'manual',
      tags: ['verbena', 'fiestas'],
    },
    reason: 'Espectáculo de verbena y fiestas populares',
    negativeSignal: 'Formato verbena fuera de tu perfil',
    contextBadge: 'Descarte Mock',
    suggestedBlockTag: 'verbena',
    origin: 'ai',
  },
  {
    artist: {
      id: 'a-mock-noise-melendi',
      name: 'Melendi',
      status: 'neutral',
      source: 'manual',
      tags: ['pop-comercial', 'rumba-pop'],
    },
    reason: 'Pop-rumba comercial de grandes pabellones',
    negativeSignal: 'Pop comercial estatal alejado de tus escenas',
    contextBadge: 'Descarte Mock',
    suggestedBlockTag: 'pop-comercial',
    origin: 'ai',
  },
  {
    artist: {
      id: 'a-mock-noise-nico-moreno',
      name: 'Nico Moreno',
      status: 'neutral',
      source: 'manual',
      tags: ['hard-techno', 'industrial-rave'],
    },
    reason: 'Hard-techno industrial de club',
    negativeSignal: 'Subgénero hard-techno habitual de descarte',
    contextBadge: 'Descarte Mock',
    suggestedBlockTag: 'hard-techno',
    origin: 'ai',
  },
];

/**
 * Deterministic mock implementation of TunerProvider supporting all 3 calibration modes.
 * Matches the request/response shape of GeminiTunerProvider.
 */
export class MockTunerProvider implements TunerProvider {
  readonly providerId = 'mock' as const;

  getTotalRounds(): number {
    return MOCK_TUNER_BATCHES.length;
  }

  async getBatch(request: TunerRequest): Promise<TunerBatch> {
    const mode: TunerMode = request.mode ?? 'affinity';
    const excluded = new Set(request.excludedArtistIds);
    const knownNames = new Set(
      (request.knownArtistNames ?? []).map((n) => n.trim().toLowerCase())
    );

    if (mode === 'mixed' || mode === 'noise') {
      const pool = mode === 'mixed' ? MOCK_MIXED_SUGGESTIONS : MOCK_NOISE_SUGGESTIONS;
      const suggestions = pool
        .filter(
          (item) =>
            !excluded.has(item.artist.id) &&
            !knownNames.has(item.artist.name.trim().toLowerCase())
        )
        .map((item) => ({
          ...item,
          artist: {
            ...item.artist,
            tags: [...item.artist.tags],
          },
        }));

      return {
        roundIndex: request.roundIndex,
        mode,
        totalRounds: 1,
        title:
          mode === 'mixed'
            ? 'Señales mixtas · Fronteras de gusto'
            : 'Limpiar ruido · Probables descartes',
        subtitle:
          mode === 'mixed'
            ? 'Valora estos casos límite para afinar dónde acaba tu zona de interés.'
            : 'Confirma lo que no quieres ver en tu radar (o rescata si algo te encaja).',
        suggestions,
        hasMore: false,
        provider: this.providerId,
      };
    }

    const totalRounds = MOCK_TUNER_BATCHES.length;
    const clampedIndex = Math.max(0, Math.min(request.roundIndex, totalRounds - 1));
    const batch = MOCK_TUNER_BATCHES[clampedIndex];

    const suggestions = batch.suggestions
      .filter((item) => !excluded.has(item.artist.id))
      .map((item) => ({
        ...item,
        artist: {
          ...item.artist,
          tags: [...item.artist.tags],
        },
        matchedSeeds: request.selectedSeeds.slice(0, 3),
        contextBadge: item.contextBadge ?? 'Demo (sin IA)',
        origin: 'ai' as const,
      }));

    return {
      roundIndex: clampedIndex,
      mode: 'affinity',
      totalRounds,
      title: batch.title,
      subtitle: batch.subtitle,
      suggestions,
      hasMore: clampedIndex < totalRounds - 1,
      provider: this.providerId,
    };
  }
}
