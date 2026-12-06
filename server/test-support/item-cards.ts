import type { BookCardRecord, ItemCardsRepo, TitleCardRecord } from '@server/modules/library'
import { buildTmdbMediaKey } from '@shared/media-key'
import type { MediaSearchItem } from '@shared/types/metadata'

/** A title's card as a test gives it: a list card, or the item's fields. */
export type TitleCardSeed = Pick<MediaSearchItem, 'kind' | 'id' | 'title'> & Partial<MediaSearchItem>

/** Items' cards held in memory: the films, series and books given are the ones the catalog knows. */
export function memoryItemCards(
  seeds: TitleCardSeed[] = [],
  books: Record<string, BookCardRecord> = {},
): ItemCardsRepo & { put(seed: TitleCardSeed): void } {
  const cards = new Map<string, TitleCardRecord>()
  const put = (seed: TitleCardSeed) => {
    const kind = seed.kind === 'movie' ? 'movie' : 'tv'
    cards.set(buildTmdbMediaKey(kind, seed.id), {
      itemId: `item-${kind}-${seed.id}`,
      kind,
      tmdbId: seed.id,
      title: seed.title,
      year: seed.releaseYear ? Number(seed.releaseYear) : null,
      premiereDate: null,
      communityRating: seed.rating ?? null,
      details: {
        ...(seed.originalTitle ? { originalTitle: seed.originalTitle } : {}),
        ...(seed.overview ? { overview: seed.overview } : {}),
        ...(seed.genres ? { genres: seed.genres } : {}),
        ...(seed.posterUrl ? { posterPath: seed.posterUrl } : {}),
        ...(seed.backdropUrl ? { backdropPath: seed.backdropUrl } : {}),
        ...(seed.logoUrl ? { logoPath: seed.logoUrl } : {}),
      },
      held: false,
    })
  }
  for (const seed of seeds) put(seed)
  return {
    put,
    async titleCards(titles) {
      const found = new Map<string, TitleCardRecord>()
      for (const title of titles) {
        const key = buildTmdbMediaKey(title.kind, title.tmdbId)
        const card = cards.get(key)
        if (card) found.set(key, card)
      }
      return found
    },
    async bookCards(mediaKeys) {
      return new Map(mediaKeys.flatMap((key) => (books[key] ? [[key, books[key]] as const] : [])))
    },
    async listDue() {
      return []
    },
    async deferRefresh() {},
    async calendar() {
      return []
    },
    async listUnreferenced() {
      return []
    },
    async remove() {},
  }
}
