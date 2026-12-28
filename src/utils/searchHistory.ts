import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeSearchText } from '../state/search';

const SEARCH_HISTORY_KEY = 'radar-conciertos:search-history:v1';
const MAX_HISTORY_ITEMS = 8;

export async function loadSearchHistory(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length >= 2)
      .slice(0, MAX_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export async function saveSearchHistory(items: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(
      SEARCH_HISTORY_KEY,
      JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS))
    );
  } catch {
    // Non-fatal in memory-only / restricted storage environments
  }
}

export function pushSearchHistoryItem(
  current: string[],
  rawTerm: string
): string[] {
  const clean = rawTerm.trim().replace(/\s+/g, ' ');
  const norm = normalizeSearchText(clean);
  if (norm.length < 2) return current;

  const filtered = current.filter(
    (entry) => normalizeSearchText(entry) !== norm
  );
  return [clean, ...filtered].slice(0, MAX_HISTORY_ITEMS);
}

export function removeSearchHistoryItem(
  current: string[],
  termToRemove: string
): string[] {
  const norm = normalizeSearchText(termToRemove);
  return current.filter((entry) => normalizeSearchText(entry) !== norm);
}
