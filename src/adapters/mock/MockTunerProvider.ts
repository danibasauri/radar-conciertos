import { MOCK_TUNER_BATCHES } from '../../data/mockTunerBatches';
import type { TunerBatch, TunerRequest } from '../../types';
import type { TunerProvider } from '../contracts';

/**
 * Deterministic 3-round mock implementation of TunerProvider.
 * Matches the request/response shape intended for Gemini API Structured Outputs.
 */
export class MockTunerProvider implements TunerProvider {
  readonly providerId = 'mock' as const;

  getTotalRounds(): number {
    return MOCK_TUNER_BATCHES.length;
  }

  async getBatch(request: TunerRequest): Promise<TunerBatch> {
    const totalRounds = MOCK_TUNER_BATCHES.length;
    const clampedIndex = Math.max(0, Math.min(request.roundIndex, totalRounds - 1));
    const batch = MOCK_TUNER_BATCHES[clampedIndex];
    const excluded = new Set(request.excludedArtistIds);

    const suggestions = batch.suggestions
      .filter((item) => !excluded.has(item.artist.id))
      .map((item) => ({
        ...item,
        artist: {
          ...item.artist,
          tags: [...item.artist.tags],
        },
        matchedSeeds: request.selectedSeeds.slice(0, 3),
      }));

    return {
      roundIndex: clampedIndex,
      totalRounds,
      title: batch.title,
      subtitle: batch.subtitle,
      suggestions,
      hasMore: clampedIndex < totalRounds - 1,
      provider: this.providerId,
    };
  }
}
