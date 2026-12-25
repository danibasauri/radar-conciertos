import { Linking } from 'react-native';

export function buildSpotifySearchUrl(artistName: string): string {
  return `https://open.spotify.com/search/${encodeURIComponent(artistName.trim())}`;
}

export function buildYouTubeLiveSearchUrl(artistName: string): string {
  const query = `${artistName.trim()} live`;
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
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
