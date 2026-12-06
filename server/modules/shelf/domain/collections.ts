// Collections and playlists: the rules for a collection's parts and a playlist's order.

import type { CollectionPartState } from '@shared/types/shelf'

// TMDB names a film series "沙丘（系列）" or "Dune Collection"; the page already says it is a series.
const SERIES_SUFFIX = /\s*(?:[（(]系列[）)]|系列|\bCollection)\s*$/u

/** A TMDB collection's name without the "series" word TMDB adds to it. */
export function collectionName(name: string): string {
  return name.replace(SERIES_SUFFIX, '').trim() || name
}

/**
 * Where a part of a collection stands: in the library, not released yet (no date, or a date
 * after today), or missing.
 */
export function collectionPartState(
  part: { releaseDate: string | null; inLibrary: boolean },
  today: string,
): CollectionPartState {
  if (part.inLibrary) return 'library'
  if (!part.releaseDate || part.releaseDate > today) return 'unreleased'
  return 'missing'
}

/** The order of a list after moving one entry to a new index (clamped to the list's end). */
export function moveEntry<T>(entries: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= entries.length) return [...entries]
  const next = [...entries]
  const [moved] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved as T)
  return next
}
