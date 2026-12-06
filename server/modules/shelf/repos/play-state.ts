import { jfMediaItems, jfUserPlayback } from '@server/db/schema'
import { and, count, desc, eq, gt, gte, inArray, isNull, sql } from 'drizzle-orm'
import type { InProgressRecord, PlayStateRecord, PlayStateRepo } from '../ports'
import { CHUNK, type Db, iso, itemByTmdbId, itemTmdbId, liveItem } from './jf'

/**
 * The play state of the built-in Jellyfin server (airfin-core's `jf_user_playback`), read and
 * written by the web player so Jellyfin clients and the web share one position and watched mark.
 */
export function createPlayStateRepo(db: Db): PlayStateRepo {
  const findSeries = async (tmdbId: number) => {
    const id = await itemByTmdbId(db, 'tv', tmdbId)
    return id ? { id } : null
  }

  return {
    async findItem(title) {
      if (title.kind === 'movie') {
        const id = await itemByTmdbId(db, 'movie', title.tmdbId)
        if (!id) return null
        const [movie] = await db
          .select({ id: jfMediaItems.id, runtimeTicks: jfMediaItems.runtimeTicks })
          .from(jfMediaItems)
          .where(eq(jfMediaItems.id, id))
          .limit(1)
        return movie ?? null
      }
      const series = await findSeries(title.tmdbId)
      if (!series) return null
      const [episode] = await db
        .select({ id: jfMediaItems.id, runtimeTicks: jfMediaItems.runtimeTicks })
        .from(jfMediaItems)
        .where(
          and(
            eq(jfMediaItems.type, 'Episode'),
            eq(jfMediaItems.rootId, series.id),
            eq(jfMediaItems.parentIndexNumber, title.seasonNumber),
            eq(jfMediaItems.indexNumber, title.episodeNumber),
            liveItem,
          ),
        )
        .limit(1)
      return episode ?? null
    },

    async listTitleItemIds(kind, tmdbId) {
      if (kind === 'movie') {
        const id = await itemByTmdbId(db, 'movie', tmdbId)
        return id ? [id] : []
      }
      const series = await findSeries(tmdbId)
      if (!series) return []
      const episodes = await db
        .select({ id: jfMediaItems.id })
        .from(jfMediaItems)
        .where(and(eq(jfMediaItems.type, 'Episode'), eq(jfMediaItems.rootId, series.id), liveItem))
      return [series.id, ...episodes.map((row) => row.id)]
    },

    async listSeriesEpisodes(tmdbId) {
      const series = await findSeries(tmdbId)
      if (!series) return []
      const rows = await db
        .select({
          id: jfMediaItems.id,
          runtimeTicks: jfMediaItems.runtimeTicks,
          seasonNumber: jfMediaItems.parentIndexNumber,
          episodeNumber: jfMediaItems.indexNumber,
        })
        .from(jfMediaItems)
        .where(and(eq(jfMediaItems.type, 'Episode'), eq(jfMediaItems.rootId, series.id), liveItem))
      return rows.flatMap((row) =>
        row.seasonNumber === null || row.episodeNumber === null
          ? []
          : [{ ...row, seasonNumber: row.seasonNumber, episodeNumber: row.episodeNumber }],
      )
    },

    async listStates(userId, itemIds) {
      const states: PlayStateRecord[] = []
      for (let start = 0; start < itemIds.length; start += CHUNK) {
        const rows = await db
          .select()
          .from(jfUserPlayback)
          .where(
            and(
              eq(jfUserPlayback.userId, userId),
              inArray(jfUserPlayback.itemId, itemIds.slice(start, start + CHUNK)),
              isNull(jfUserPlayback.deletedAt),
            ),
          )
        states.push(...rows.map(toRecord))
      }
      return states
    },

    async saveStates(userId, states) {
      // Nine values a row, so a batch stays within D1's bound-parameter limit.
      for (let start = 0; start < states.length; start += 10) {
        await db
          .insert(jfUserPlayback)
          .values(
            states.slice(start, start + 10).map((state) => ({
              userId,
              itemId: state.itemId,
              positionTicks: state.positionTicks,
              isPlayed: state.isPlayed,
              playCount: state.playCount,
              lastPlayedAt: state.lastPlayedAt === null ? null : Date.parse(state.lastPlayedAt),
              createdAt: Date.parse(state.updatedAt),
              updatedAt: Date.parse(state.updatedAt),
            })),
          )
          .onConflictDoUpdate({
            target: [jfUserPlayback.userId, jfUserPlayback.itemId],
            set: {
              positionTicks: sql`excluded.position_ticks`,
              isPlayed: sql`excluded.is_played`,
              playCount: sql`excluded.play_count`,
              lastPlayedAt: sql`excluded.last_played_at`,
              updatedAt: sql`excluded.updated_at`,
              deletedAt: null,
            },
          })
      }
    },

    async listInProgress(userId, limit) {
      const rows = await db
        .select({
          type: jfMediaItems.type,
          tmdbId: itemTmdbId,
          seriesId: jfMediaItems.rootId,
          title: jfMediaItems.title,
          seasonNumber: jfMediaItems.parentIndexNumber,
          episodeNumber: jfMediaItems.indexNumber,
          details: jfMediaItems.details,
          runtimeTicks: jfMediaItems.runtimeTicks,
          positionTicks: jfUserPlayback.positionTicks,
          isPlayed: jfUserPlayback.isPlayed,
          lastPlayedAt: sql<number>`coalesce(${jfUserPlayback.lastPlayedAt}, ${jfUserPlayback.updatedAt})`,
        })
        .from(jfUserPlayback)
        .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfUserPlayback.itemId))
        .where(
          and(
            eq(jfUserPlayback.userId, userId),
            isNull(jfUserPlayback.deletedAt),
            liveItem,
            eq(jfUserPlayback.isPlayed, false),
            gt(jfUserPlayback.positionTicks, 0),
            inArray(jfMediaItems.type, ['Movie', 'Episode']),
          ),
        )
        .orderBy(desc(sql`coalesce(${jfUserPlayback.lastPlayedAt}, ${jfUserPlayback.updatedAt})`))
        .limit(limit)

      const seriesIds = [
        ...new Set(rows.flatMap((row) => (row.type === 'Episode' && row.seriesId ? [row.seriesId] : []))),
      ]
      const series = new Map<
        string,
        { tmdbId: number | null; title: string; backdropPath: string | null; posterPath: string | null }
      >()
      for (let start = 0; start < seriesIds.length; start += CHUNK) {
        const found = await db
          .select({
            id: jfMediaItems.id,
            tmdbId: itemTmdbId,
            title: jfMediaItems.title,
            details: jfMediaItems.details,
          })
          .from(jfMediaItems)
          .where(inArray(jfMediaItems.id, seriesIds.slice(start, start + CHUNK)))
        for (const { details, ...item } of found) {
          series.set(item.id, {
            ...item,
            backdropPath: details.backdropPath ?? null,
            posterPath: details.posterPath ?? null,
          })
        }
      }

      const items: InProgressRecord[] = []
      for (const row of rows) {
        const state = {
          positionTicks: row.positionTicks,
          isPlayed: row.isPlayed,
          runtimeTicks: row.runtimeTicks,
          lastPlayedAt: iso(Number(row.lastPlayedAt)),
        }
        const backdropPath = row.details.backdropPath ?? null
        const posterPath = row.details.posterPath ?? null
        const stillPath = row.details.stillPath ?? null
        if (row.type === 'Movie') {
          if (row.tmdbId === null) continue
          items.push({
            kind: 'movie',
            tmdbId: row.tmdbId,
            seasonNumber: null,
            episodeNumber: null,
            title: row.title,
            episodeTitle: null,
            backdropPath,
            posterPath,
            stillPath: null,
            ...state,
          })
          continue
        }
        const show = row.seriesId ? series.get(row.seriesId) : undefined
        if (!show || show.tmdbId === null || row.seasonNumber === null || row.episodeNumber === null) continue
        items.push({
          kind: 'episode',
          tmdbId: show.tmdbId,
          seasonNumber: row.seasonNumber,
          episodeNumber: row.episodeNumber,
          title: show.title,
          episodeTitle: row.title,
          backdropPath: show.backdropPath ?? backdropPath,
          posterPath: show.posterPath,
          stillPath,
          ...state,
        })
      }
      return items
    },

    async countPlayedSince(userId, since) {
      const rows = await db
        .select({ value: count() })
        .from(jfUserPlayback)
        .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfUserPlayback.itemId))
        .where(
          and(
            eq(jfUserPlayback.userId, userId),
            inArray(jfMediaItems.type, ['Movie', 'Episode']),
            gte(
              sql`coalesce(${jfUserPlayback.lastPlayedAt}, ${jfUserPlayback.updatedAt})`,
              new Date(since).toISOString(),
            ),
          ),
        )
      return rows[0]?.value ?? 0
    },
  }
}

function toRecord(row: typeof jfUserPlayback.$inferSelect): PlayStateRecord {
  return {
    itemId: row.itemId,
    positionTicks: row.positionTicks,
    isPlayed: row.isPlayed,
    playCount: row.playCount,
    lastPlayedAt: iso(row.lastPlayedAt),
    updatedAt: iso(row.updatedAt),
  }
}
