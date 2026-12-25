import { MOCK_ARTISTS } from '../../data/mockArtists';
import { MOCK_ONBOARDING_SEEDS } from '../../data/mockTunerBatches';
import type { Artist, TunerSeedOption } from '../../types';
import type { ArtistSeedProvider } from '../contracts';

/**
 * In-memory mock implementation of ArtistSeedProvider.
 * Designed so Spotify OAuth can replace or augment this later without UI changes.
 */
export class MockArtistSeedProvider implements ArtistSeedProvider {
  readonly sourceId = 'mock-seeds-v1';

  async getSeedArtists(): Promise<Artist[]> {
    return MOCK_ARTISTS.map((artist) => ({
      ...artist,
      tags: [...artist.tags],
      externalIds: artist.externalIds ? { ...artist.externalIds } : undefined,
    }));
  }

  async getOnboardingSeedOptions(): Promise<TunerSeedOption[]> {
    return MOCK_ONBOARDING_SEEDS.map((option) => ({
      ...option,
      tags: [...option.tags],
    }));
  }

  async searchArtists(query: string): Promise<Artist[]> {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return [];
    return MOCK_ARTISTS.filter(
      (artist) =>
        artist.name.toLowerCase().includes(normalized) ||
        artist.tags.some((tag) => tag.toLowerCase().includes(normalized))
    ).map((artist) => ({
      ...artist,
      tags: [...artist.tags],
    }));
  }
}
