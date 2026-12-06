import { jfMediaItems } from '@server/db/schema'
import { inArray } from 'drizzle-orm'
import type { CatalogEntry } from '../ports'
import { chunks, type Db, tmdbIdOf } from './jf'

type MediaItemRow = typeof jfMediaItems.$inferSelect

/**
 * Catalog items as collections and playlists list them. An episode carries its series' TMDB id,
 * title and poster, so it reads as "Series · S1E2".
 */
export async function toCatalogEntries(db: Db, items: MediaItemRow[]): Promise<CatalogEntry[]> {
  const ids = [...new Set(items.map((item) => (item.type === 'Episode' && item.rootId ? item.rootId : item.id)))]
  const tops = new Map<string, { item: MediaItemRow; tmdbId: number | null }>()
  for (const chunk of chunks(ids)) {
    const rows = await db
      .select({ item: jfMediaItems, tmdbId: tmdbIdOf(jfMediaItems.id) })
      .from(jfMediaItems)
      .where(inArray(jfMediaItems.id, chunk))
    for (const row of rows) tops.set(row.item.id, row)
  }
  return items.map((item) => {
    const episode = item.type === 'Episode'
    const show = episode && item.rootId ? tops.get(item.rootId)?.item : undefined
    const details = item.details ?? {}
    const showDetails = show?.details ?? {}
    return {
      itemId: item.id,
      type: item.type,
      tmdbId: (episode ? (item.rootId ? tops.get(item.rootId)?.tmdbId : null) : tops.get(item.id)?.tmdbId) ?? null,
      title: show?.title ?? item.title,
      episodeTitle: show ? item.title : null,
      seasonNumber: episode ? item.parentIndexNumber : null,
      episodeNumber: episode ? item.indexNumber : null,
      year: item.year ?? show?.year ?? null,
      overview: details.overview ?? showDetails.overview ?? null,
      rating: item.communityRating ?? show?.communityRating ?? null,
      posterPath: showDetails.posterPath ?? details.posterPath ?? null,
      backdropPath: details.stillPath ?? details.backdropPath ?? showDetails.backdropPath ?? null,
      runtimeTicks: item.runtimeTicks,
    }
  })
}
