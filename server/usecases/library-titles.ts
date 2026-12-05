// The drive's film library for members: every film and series it holds (G15).
// Rules for kinds and ordering live in domain/library-title.ts.

import { compareLibraryTitles, isAnimation, matchesLibraryKind } from '@server/domain/library-title'
import { buildTmdbMediaKey } from '@shared/media-key'
import type { LibraryTitle, LibraryTitleKind, LibraryTitleSort, LibraryTitles } from '@shared/types'
import type { Deps } from './deps'
import type { IndexedTitle } from './ports'
import { listTitleSummaries, summaryValue } from './title-summaries'

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p'

export async function listLibraryTitles(
  deps: Deps,
  input: { kind: LibraryTitleKind; genre?: string; sort: LibraryTitleSort },
  reader?: { userId: string; language?: string },
): Promise<LibraryTitles> {
  const titles = (await deps.mediaFilesRepo.listTitles()).map((indexed) => ({
    indexed,
    anime: isAnimation(indexed.catalog?.genres ?? []),
    kind: indexed.mediaType === 'movie' ? ('movie' as const) : ('tv' as const),
  }))
  const ofKind = titles.filter((title) => matchesLibraryKind(title, input.kind))
  const genres = [...new Set(ofKind.flatMap((title) => title.indexed.catalog?.genres ?? []))].sort((a, b) =>
    a.localeCompare(b),
  )
  const order = compareLibraryTitles(input.sort)
  const items = ofKind
    .filter((title) => !input.genre || (title.indexed.catalog?.genres ?? []).includes(input.genre))
    .map((title) => ({
      ...title,
      sortable: {
        addedAt: title.indexed.addedAt,
        title: title.indexed.catalog?.title ?? null,
        rating: title.indexed.catalog?.rating ?? null,
      },
    }))
    .sort((a, b) => order(a.sortable, b.sortable))
    .map(({ indexed, anime, kind }) => libraryTitle(indexed, kind, anime))
  if (reader) {
    const summaries = await listTitleSummaries(
      deps,
      items.flatMap(({ kind, id, media }) => (media ? [] : [{ kind, tmdbId: id }])),
      reader,
    )
    for (const item of items) item.media ??= summaryValue(summaries.get(item.mediaKey)) ?? null
  }
  return { items, genres }
}

function libraryTitle(indexed: IndexedTitle, kind: 'movie' | 'tv', anime: boolean): LibraryTitle {
  const { catalog } = indexed
  return {
    mediaKey: buildTmdbMediaKey(kind, indexed.tmdbId),
    kind,
    id: indexed.tmdbId,
    addedAt: new Date(indexed.addedAt).toISOString(),
    anime,
    media: catalog
      ? {
          id: indexed.tmdbId,
          kind,
          title: catalog.title,
          originalTitle: catalog.originalTitle ?? catalog.title,
          overview: catalog.overview ?? '',
          posterUrl: imageUrl(catalog.posterPath, 'w342'),
          backdropUrl: imageUrl(catalog.backdropPath, 'w780'),
          releaseYear: catalog.year ? String(catalog.year) : null,
          rating: catalog.rating ? Math.round(catalog.rating * 10) / 10 : null,
          genres: catalog.genres,
        }
      : null,
  }
}

/** A catalog image path at a TMDB size; an absolute URL stays as it is. */
export function imageUrl(path: string | null, size: string): string | null {
  if (!path) return null
  if (/^https?:\/\//.test(path)) return path
  return `${TMDB_IMAGE_BASE}/${size}${path.startsWith('/') ? path : `/${path}`}`
}
