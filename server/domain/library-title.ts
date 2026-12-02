// The drive's film library: every film and series with indexed files, filtered by
// kind and genre and ordered for browsing.

import type { LibraryTitleKind, LibraryTitleSort, MediaKind } from '@shared/types'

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
