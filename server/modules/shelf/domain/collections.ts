import type { CollectionPartState } from '@shared/types/shelf'

const SERIES_SUFFIX = /\s*(?:[（(]系列[）)]|系列|\bCollection)\s*$/u

export function collectionName(name: string): string {
  return name.replace(SERIES_SUFFIX, '').trim() || name
}

export function collectionPartState(
  part: { releaseDate: string | null; inLibrary: boolean },
  today: string,
): CollectionPartState {
  if (part.inLibrary) return 'library'
  if (!part.releaseDate || part.releaseDate > today) return 'unreleased'
  return 'missing'
}

export function moveEntry<T>(entries: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= entries.length) return [...entries]
  const next = [...entries]
  const [moved] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved as T)
  return next
}

export const AUDIO_ITEM_TYPES = ['Audio', 'MusicAlbum', 'AudioBook'] as const
