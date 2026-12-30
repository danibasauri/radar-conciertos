import { Linking, Platform } from 'react-native';

export function buildSpotifySearchUrl(
  artistName: string,
  spotifyId?: string
): string {
  const cleanId = spotifyId?.trim();
  if (cleanId) {
    return `https://open.spotify.com/artist/${encodeURIComponent(cleanId)}`;
  }
  return `https://open.spotify.com/search/${encodeURIComponent(artistName.trim())}`;
}

export function buildYouTubeLiveSearchUrl(artistName: string): string {
  const query = `${artistName.trim()} live`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

export function buildVenueMapsUrls(venue: {
  name: string;
  city?: string;
  lat: number;
  lng: number;
}): { primary: string; fallback: string } {
  const label = [venue.name, venue.city].filter(Boolean).join(', ');
  const encodedLabel = encodeURIComponent(label);
  const coords = `${venue.lat},${venue.lng}`;
  const webFallback = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.name} ${venue.city ?? ''}`.trim() || coords)}`;

  if (Platform.OS === 'ios') {
    return {
      primary: `http://maps.apple.com/?ll=${coords}&q=${encodedLabel}`,
      fallback: webFallback,
    };
  }
  if (Platform.OS === 'android') {
    return {
      primary: `geo:${coords}?q=${coords}(${encodedLabel})`,
      fallback: webFallback,
    };
  }
  return {
    primary: webFallback,
    fallback: webFallback,
  };
}

export async function openVenueInMaps(venue: {
  name: string;
  city?: string;
  lat: number;
  lng: number;
}): Promise<boolean> {
  const { primary, fallback } = buildVenueMapsUrls(venue);
  // On Android 11+, `Linking.canOpenURL('geo:...')` returns false without manifest `<queries>`,
  // so attempt `openURL` directly for native map URIs before falling back to web Google Maps.
  if (primary.startsWith('geo:')) {
    try {
      await Linking.openURL(primary);
      return true;
    } catch {
      return openExternalUrl(fallback);
    }
  }
  const openedPrimary = await openExternalUrl(primary);
  if (openedPrimary) return true;
  if (fallback !== primary) {
    return openExternalUrl(fallback);
  }
  return false;
}

export async function openExternalUrl(url: string): Promise<boolean> {
  try {
    const supported = await Linking.canOpenURL(url);
    if (!supported) {
      return false;
    }
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}
