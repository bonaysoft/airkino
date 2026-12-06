// The drive's film library: every film and series with indexed files, filtered by
// kind and genre and ordered for browsing.

import type { MediaKind } from '@shared/types/common'
import type { LibraryTitleKind, LibraryTitleSort } from '@shared/types/library'

// TMDB's Animation genre (id 16) by name, in the languages the catalog can be read in.
const ANIMATION_GENRES = new Set([
  'animation',
  '动画',
  '動畫',
  '动漫',
  'アニメーション',
  '애니메이션',
  'animación',
  'animação',
])

/** Whether a title's genres make it animation (anime, in the library's kind filter). */
export function isAnimation(genres: readonly string[]): boolean {
  return genres.some((genre) => ANIMATION_GENRES.has(genre.trim().toLowerCase()))
}

/** Whether a title falls under a kind: anime is animation, film and series are everything else. */
export function matchesLibraryKind(title: { kind: MediaKind; anime: boolean }, kind: LibraryTitleKind): boolean {
  if (kind === 'all') return true
  if (kind === 'anime') return title.anime
  return !title.anime && title.kind === kind
}

export interface SortableLibraryTitle {
  addedAt: number
  title: string | null
  rating: number | null
}

/** Newest addition first; rating highest first; title A to Z. Ties fall back to newest. */
export function compareLibraryTitles(sort: LibraryTitleSort) {
  return (a: SortableLibraryTitle, b: SortableLibraryTitle): number => {
    const newest = b.addedAt - a.addedAt
    if (sort === 'rating') return (b.rating ?? -1) - (a.rating ?? -1) || newest
    if (sort === 'title') {
      if (a.title === null || b.title === null) return (a.title === null ? 1 : 0) - (b.title === null ? 1 : 0) || newest
      return a.title.localeCompare(b.title) || newest
    }
    return newest
  }
}

/** How far back from a series' newest file its latest batch of episodes reaches. */
export const NEW_EPISODES_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export interface IndexedEpisodeFile {
  seasonNumber: number | null
  episodeNumber: number | null
  /** When the file was indexed (epoch ms). */
  createdAt: number
}

/**
 * The episodes a series in the library gained lately, as Home reads them ("Season 2 · 3 new
 * episodes"): the season of its newest file, and how many of that season's episodes arrived
 * within a week of it. Null when the whole series arrived at once, which Home shows by when it
 * was added instead.
 */
export function latestEpisodeAddition(
  files: readonly IndexedEpisodeFile[],
): { seasonNumber: number; episodeCount: number } | null {
  const episodes = files.filter(
    (file): file is IndexedEpisodeFile & { seasonNumber: number; episodeNumber: number } =>
      file.seasonNumber !== null && file.episodeNumber !== null,
  )
  const newest = episodes.reduce<(typeof episodes)[number] | null>(
    (latest, file) => (latest === null || file.createdAt > latest.createdAt ? file : latest),
    null,
  )
  if (!newest) return null
  const since = newest.createdAt - NEW_EPISODES_WINDOW_MS
  if (!episodes.some((file) => file.createdAt < since)) return null
  const added = new Set(
    episodes
      .filter((file) => file.createdAt >= since && file.seasonNumber === newest.seasonNumber)
      .map((file) => file.episodeNumber),
  )
  return { seasonNumber: newest.seasonNumber, episodeCount: added.size }
}
