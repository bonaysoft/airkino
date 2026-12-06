// The card each item carries (ADR 0024): what lists show, read from D1 alone, and what the one
// refresher reads again. Episodes of the series members follow or mark are items too, virtual
// until held, so the calendar reads their air dates here.
import { jfCustomListItems, jfMediaItemExternalIds, jfMediaItems, jfUserPlayback, requests } from '@server/db/schema'
import { buildTmdbMediaKey } from '@shared/media-key'
import { MediaCatalog } from '@tftt/airfin-core'
import { and, asc, between, eq, inArray, isNotNull, isNull, lt, or, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import {
  BOOK_ITEM_PROVIDERS,
  bookKey,
  bookOfExternalId,
  type CatalogKey,
  episodeKey,
  movieKey,
  PROVIDERS,
  seriesKey,
} from '../domain/item-keys'
import type { BookCardRecord, CalendarItemRecord, CardDetails, DueItem, ItemCardsRepo, TitleCardRecord } from '../ports'
import { CHUNK, chunks, type Db, externalIdOf, itemsByExternalIds, liveItem } from './jf'

/** The works the refresher reads: films, series and books, each at the top of its tree. */
const WORKS = ['Movie', 'Series', 'Book', 'AudioBook'] as const

/** The ids a work's key is read from. */
const WORK_PROVIDERS = [PROVIDERS.tmdbMovie, PROVIDERS.tmdbTv, ...BOOK_ITEM_PROVIDERS]

/** A work's own id, as `provider<TAB>id`, the earliest one first. */
const workIdOf = sql<string | null>`(select "wid"."provider" || char(9) || "wid"."external_id"
  from ${jfMediaItemExternalIds} as "wid"
  where "wid"."item_id" = ${jfMediaItems}."id" and "wid"."deleted_at" is null
    and ("wid"."provider" in (${sql.join(
      WORK_PROVIDERS.map((provider) => sql`${provider}`),
      sql`, `,
    )}))
  order by "wid"."created_at", "wid"."id" limit 1)`

const series = alias(jfMediaItems, 'series_item')

export function createItemCardsRepo(db: Db): ItemCardsRepo {
  return {
    async titleCards(titles) {
      const cards = new Map<string, TitleCardRecord>()
      for (const kind of ['movie', 'tv'] as const) {
        const ids = titles.filter((title) => title.kind === kind).map((title) => String(title.tmdbId))
        if (ids.length === 0) continue
        const items = await itemsByExternalIds(db, kind === 'movie' ? PROVIDERS.tmdbMovie : PROVIDERS.tmdbTv, ids)
        const byItem = new Map([...items].map(([tmdbId, itemId]) => [itemId, Number(tmdbId)]))
        for (const chunk of chunks([...byItem.keys()])) {
          const rows = await db.select().from(jfMediaItems).where(inArray(jfMediaItems.id, chunk))
          for (const row of rows) {
            const tmdbId = byItem.get(row.id) as number
            cards.set(buildTmdbMediaKey(kind, tmdbId), {
              itemId: row.id,
              kind,
              tmdbId,
              title: row.title,
              year: row.year,
              premiereDate: row.premiereDate,
              communityRating: row.communityRating,
              details: (row.details ?? {}) as CardDetails,
              held: row.addedAt !== null,
            })
          }
        }
      }
      return cards
    },

    async bookCards(mediaKeys) {
      const cards = new Map<string, BookCardRecord>()
      const byProvider = new Map<string, Map<string, string>>()
      for (const mediaKey of mediaKeys) {
        const key = bookKey(mediaKey, 'ebook')
        if (!key || key.type === 'Season' || key.type === 'Episode') continue
        const ids = byProvider.get(key.provider) ?? new Map<string, string>()
        ids.set(key.externalId, mediaKey)
        byProvider.set(key.provider, ids)
      }
      for (const [provider, ids] of byProvider) {
        const items = await itemsByExternalIds(db, provider, [...ids.keys()])
        const keyOf = new Map([...items].map(([externalId, itemId]) => [itemId, ids.get(externalId) as string]))
        for (const chunk of chunks([...keyOf.keys()])) {
          const rows = await db.select().from(jfMediaItems).where(inArray(jfMediaItems.id, chunk))
          for (const row of rows) {
            cards.set(keyOf.get(row.id) as string, {
              title: row.title,
              year: row.year,
              details: (row.details ?? {}) as CardDetails,
            })
          }
        }
      }
      return cards
    },

    async listDue({ before, airingBefore, itemIds }, limit) {
      const work = and(inArray(jfMediaItems.type, [...WORKS]), isNull(jfMediaItems.parentId))
      const heldEpisode = and(
        eq(jfMediaItems.type, 'Episode'),
        isNotNull(jfMediaItems.addedAt),
        isNotNull(jfMediaItems.parentIndexNumber),
      )
      const due = or(
        isNull(jfMediaItems.refreshedAt),
        lt(jfMediaItems.refreshedAt, before),
        and(
          eq(jfMediaItems.type, 'Series'),
          eq(jfMediaItems.status, 'Continuing'),
          lt(jfMediaItems.refreshedAt, airingBefore),
        ),
        and(
          eq(jfMediaItems.type, 'Episode'),
          eq(series.status, 'Continuing'),
          lt(jfMediaItems.refreshedAt, airingBefore),
        ),
      ) as SQL
      const rows = await db
        .select({
          id: jfMediaItems.id,
          type: jfMediaItems.type,
          refreshedAt: jfMediaItems.refreshedAt,
          season: jfMediaItems.parentIndexNumber,
          episode: jfMediaItems.indexNumber,
          workId: workIdOf,
          seriesTmdbId: externalIdOf(series.id, PROVIDERS.tmdbTv),
        })
        .from(jfMediaItems)
        .leftJoin(series, eq(series.id, jfMediaItems.rootId))
        .where(and(liveItem, or(work, heldEpisode), itemIds ? inArray(jfMediaItems.id, itemIds.slice(0, CHUNK)) : due))
        .orderBy(sql`coalesce(${jfMediaItems.refreshedAt}, 0)`, asc(jfMediaItems.id))
        .limit(limit)
      return rows.flatMap((row): DueItem[] => {
        const base = { itemId: row.id, refreshedAt: row.refreshedAt }
        if (row.type === 'Episode') {
          const tmdbId = Number(row.seriesTmdbId)
          if (!(tmdbId > 0) || row.season === null || row.episode === null) return []
          return [
            { ...base, key: episodeKey(tmdbId, row.season, row.episode), mediaKey: buildTmdbMediaKey('tv', tmdbId) },
          ]
        }
        const [provider, externalId] = row.workId?.split('\t') ?? []
        if (!provider || !externalId) return []
        const tmdbId = Number(externalId)
        if (provider === PROVIDERS.tmdbMovie && tmdbId > 0) {
          return [{ ...base, key: movieKey(tmdbId), mediaKey: buildTmdbMediaKey('movie', tmdbId) }]
        }
        if (provider === PROVIDERS.tmdbTv && tmdbId > 0) {
          return [{ ...base, key: seriesKey(tmdbId), mediaKey: buildTmdbMediaKey('tv', tmdbId) }]
        }
        const book = bookOfExternalId({ provider, externalId })
        if (!book) return []
        const key: CatalogKey = { type: row.type === 'AudioBook' ? 'AudioBook' : 'Book', provider, externalId }
        return [{ ...base, key, mediaKey: book.mediaKey }]
      })
    },

    async deferRefresh(itemId, refreshedAt) {
      await db.update(jfMediaItems).set({ refreshedAt }).where(eq(jfMediaItems.id, itemId))
    },

    async calendar({ movieItemIds, seriesItemIds, from, to }) {
      const entries: CalendarItemRecord[] = []
      for (const chunk of chunks([...new Set(movieItemIds)])) {
        // A member's saved films are few; each release kind's date is in the card, read here.
        const rows = await db
          .select({
            item: jfMediaItems,
            tmdbId: externalIdOf(jfMediaItems.id, PROVIDERS.tmdbMovie),
          })
          .from(jfMediaItems)
          .where(and(inArray(jfMediaItems.id, chunk), liveItem))
        for (const { item, tmdbId } of rows) {
          if (!(Number(tmdbId) > 0)) continue
          const details = (item.details ?? {}) as CardDetails
          const releases =
            details.releases ?? (item.premiereDate ? [{ date: item.premiereDate, release: 'theatrical' as const }] : [])
          for (const { date, release } of releases) {
            if (date < from || date > to) continue
            entries.push({
              titleItemId: item.id,
              kind: 'movie',
              tmdbId: Number(tmdbId),
              title: item.title,
              posterPath: details.posterPath ?? null,
              genres: details.genres ?? [],
              date,
              seasonNumber: null,
              episodeNumber: null,
              episodeTitle: null,
              airTime: null,
              release,
              seasonFinale: false,
              held: item.addedAt !== null,
            })
          }
        }
      }
      for (const chunk of chunks([...new Set(seriesItemIds)])) {
        const rows = await db
          .select({
            episode: jfMediaItems,
            show: series,
            tmdbId: externalIdOf(series.id, PROVIDERS.tmdbTv),
          })
          .from(jfMediaItems)
          .innerJoin(series, eq(series.id, jfMediaItems.rootId))
          .where(
            and(
              inArray(jfMediaItems.rootId, chunk),
              eq(jfMediaItems.type, 'Episode'),
              liveItem,
              between(jfMediaItems.premiereDate, from, to),
            ),
          )
        for (const { episode, show, tmdbId } of rows) {
          const details = (show.details ?? {}) as CardDetails
          if (!episode.premiereDate || !(Number(tmdbId) > 0)) continue
          entries.push({
            titleItemId: show.id,
            kind: 'tv',
            tmdbId: Number(tmdbId),
            title: show.title,
            posterPath: details.posterPath ?? null,
            genres: details.genres ?? [],
            date: episode.premiereDate,
            seasonNumber: episode.parentIndexNumber,
            episodeNumber: episode.indexNumber,
            episodeTitle: /^Episode \d+$/u.test(episode.title) ? null : episode.title,
            airTime: (episode.details as CardDetails | null)?.airTime ?? null,
            release: null,
            seasonFinale: (episode.details as CardDetails | null)?.seasonFinale === true,
            held: episode.addedAt !== null,
          })
        }
      }
      return entries
    },

    async listUnreferenced(createdBefore, limit) {
      const part = alias(jfMediaItems, 'part')
      // The item itself or anything under it.
      const inTree = (column: SQL) => sql`(${column} = ${jfMediaItems.id} or ${column} in (
        select ${part.id} from ${jfMediaItems} as ${part} where ${part.rootId} = ${jfMediaItems.id}))`
      const rows = await db
        .select({ id: jfMediaItems.id, type: jfMediaItems.type, workId: workIdOf })
        .from(jfMediaItems)
        .where(
          and(
            liveItem,
            inArray(jfMediaItems.type, [...WORKS]),
            isNull(jfMediaItems.parentId),
            isNull(jfMediaItems.addedAt),
            lt(jfMediaItems.createdAt, createdBefore),
            sql`not exists (select 1 from ${jfMediaItems} as ${part} where ${part.rootId} = ${jfMediaItems.id}
              and ${part.deletedAt} is null and ${part.addedAt} is not null)`,
            // A member's row keeps the work while it says something: unsaving leaves the row, empty.
            sql`not exists (select 1 from ${jfUserPlayback} where ${jfUserPlayback.deletedAt} is null
              and (${jfUserPlayback.favoritedAt} is not null or ${jfUserPlayback.isPlayed} = 1
                or ${jfUserPlayback.positionTicks} > 0 or ${jfUserPlayback.textPosition} is not null)
              and ${inTree(sql`${jfUserPlayback.itemId}`)})`,
            sql`not exists (select 1 from ${jfCustomListItems} where ${jfCustomListItems.deletedAt} is null
              and ${inTree(sql`${jfCustomListItems.itemId}`)})`,
            // A request, open or not, names its item.
            sql`not exists (select 1 from ${requests} where ${inTree(sql`${requests.itemId}`)})`,
          ),
        )
        .orderBy(asc(jfMediaItems.createdAt), asc(jfMediaItems.id))
        .limit(limit)
      return rows.flatMap((row) => {
        const [provider, externalId] = row.workId?.split('\t') ?? []
        if (!provider || !externalId) return []
        if (provider === PROVIDERS.tmdbMovie)
          return [{ itemId: row.id, mediaKey: buildTmdbMediaKey('movie', Number(externalId)) }]
        if (provider === PROVIDERS.tmdbTv)
          return [{ itemId: row.id, mediaKey: buildTmdbMediaKey('tv', Number(externalId)) }]
        const book = bookOfExternalId({ provider, externalId })
        return book ? [{ itemId: row.id, mediaKey: book.mediaKey }] : []
      })
    },

    async remove(itemIds) {
      const catalog = new MediaCatalog(db)
      for (const itemId of itemIds) await catalog.removeItem(itemId)
    },
  }
}
