import type { createDb } from '@server/db/client'
import { jfMediaItems } from '@server/db/schema'
import type { CatalogEntry } from '@server/usecases/ports'
import { inArray } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>
type MediaItemRow = typeof jfMediaItems.$inferSelect

// D1 limits a statement to 100 bound parameters.
const CHUNK = 90

/**
 * Catalog items as collections and playlists list them. An episode carries its series' TMDB id,
 * title and poster, so it reads as "Series · S1E2".
 */
export async function toCatalogEntries(db: Db, items: MediaItemRow[]): Promise<CatalogEntry[]> {
  const seriesIds = [
    ...new Set(items.flatMap((item) => (item.type === 'Episode' && item.seriesId ? [item.seriesId] : []))),
  ]
  const series = new Map<string, MediaItemRow>()
  for (let start = 0; start < seriesIds.length; start += CHUNK) {
    const rows = await db
      .select()
      .from(jfMediaItems)
      .where(inArray(jfMediaItems.id, seriesIds.slice(start, start + CHUNK)))
    for (const row of rows) series.set(row.id, row)
  }
  return items.map((item) => {
    const show = item.type === 'Episode' && item.seriesId ? series.get(item.seriesId) : undefined
    return {
      itemId: item.id,
      type: item.type,
      tmdbId: item.type === 'Episode' ? (show?.tmdbId ?? null) : item.tmdbId,
      title: show?.title ?? item.title,
      episodeTitle: show ? item.title : null,
      seasonNumber: item.seasonNumber,
      episodeNumber: item.episodeNumber,
      year: item.year ?? show?.year ?? null,
      overview: item.overview ?? show?.overview ?? null,
      rating: item.communityRating ?? show?.communityRating ?? null,
      posterPath: show?.posterPath ?? item.posterPath,
      backdropPath: item.stillPath ?? item.backdropPath ?? show?.backdropPath ?? null,
      runtimeTicks: item.runtimeTicks,
    }
  })
}
