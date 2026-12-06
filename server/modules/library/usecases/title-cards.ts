// The card of a work is stored once, on its item (ADR 0024). A list reads cards from D1 alone, so
// it makes no call to AirMeta per entry and still shows its cards while AirMeta is away; the card
// refresher (`item-refresh.ts`) keeps them fresh.

import { ResourceNotFoundError } from '@server/kernel/errors'
import { buildTmdbMediaKey } from '@shared/media-key'
import type { MediaSearchItem } from '@shared/types/metadata'
import type { ItemCardsRepo, TitleCardRecord } from '../ports'

type Deps = { itemCards: ItemCardsRepo }

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p'

export type TitleRef = { kind: 'movie' | 'tv'; tmdbId: number }

/** The cards of films and series the catalog knows, by media key, from D1 alone. */
export async function titleCards(deps: Deps, titles: readonly TitleRef[]): Promise<Map<string, MediaSearchItem>> {
  const cards = new Map<string, MediaSearchItem>()
  if (titles.length === 0) return cards
  for (const [mediaKey, record] of await deps.itemCards.titleCards(titles)) cards.set(mediaKey, mediaCard(record))
  return cards
}

/**
 * One film's or series' card, for an operation on that title (a request, a follow, a stream
 * search), each of which makes the title's item first: its item's card.
 */
export async function titleCard(deps: Deps, title: TitleRef): Promise<MediaSearchItem> {
  const mediaKey = buildTmdbMediaKey(title.kind, title.tmdbId)
  const known = (await deps.itemCards.titleCards([title])).get(mediaKey)
  if (!known) throw new ResourceNotFoundError(`${mediaKey} is not in the catalog.`)
  return mediaCard(known)
}

/** A list's card of a film or a series, from its item's. */
export function mediaCard(record: TitleCardRecord): MediaSearchItem {
  const { details } = record
  return {
    id: record.tmdbId,
    kind: record.kind,
    title: record.title,
    originalTitle: details.originalTitle ?? record.title,
    overview: details.overview ?? '',
    posterUrl: imageUrl(details.posterPath ?? null, 'w342'),
    backdropUrl: imageUrl(details.backdropPath ?? null, 'w1280'),
    logoUrl: imageUrl(details.logoPath ?? null, 'w500'),
    releaseYear: record.year === null ? null : String(record.year),
    rating: record.communityRating,
    genres: details.genres ?? [],
  }
}

/** A catalog image path at a TMDB size; an absolute URL stays as it is. */
export function imageUrl(path: string | null, size: string): string | null {
  if (!path) return null
  if (/^https?:\/\//.test(path)) return path
  return `${TMDB_IMAGE_BASE}/${size}${path.startsWith('/') ? path : `/${path}`}`
}
