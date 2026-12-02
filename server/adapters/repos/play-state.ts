import type { createDb } from '@server/db/client'
import { jfMediaItems, jfUserPlayback } from '@server/db/schema'
import type { InProgressRecord, PlayStateRecord, PlayStateRepo, TitlePlayMarks } from '@server/usecases/ports'
import { and, count, desc, eq, gt, inArray, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

// D1 limits a statement to 100 bound parameters.
const CHUNK = 90

/**
 * The play state of the built-in Jellyfin server (airfin-core's `jf_user_playback`), read and
 * written by the web player so Jellyfin clients and the web share one position and watched mark.
 */
export function createPlayStateRepo(db: Db): PlayStateRepo {
  const findSeries = async (tmdbId: number) => {
    const [series] = await db
      .select({ id: jfMediaItems.id })
      .from(jfMediaItems)
      .where(and(eq(jfMediaItems.type, 'Series'), eq(jfMediaItems.tmdbId, tmdbId)))
      .limit(1)
    return series ?? null
  }

  return {
    async findItem(title) {
      if (title.kind === 'movie') {
        const [movie] = await db
          .select({ id: jfMediaItems.id, runtimeTicks: jfMediaItems.runtimeTicks })
          .from(jfMediaItems)
          .where(and(eq(jfMediaItems.type, 'Movie'), eq(jfMediaItems.tmdbId, title.tmdbId)))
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
            eq(jfMediaItems.seriesId, series.id),
            eq(jfMediaItems.seasonNumber, title.seasonNumber),
            eq(jfMediaItems.episodeNumber, title.episodeNumber),
          ),
        )
        .limit(1)
      return episode ?? null
    },

    async listTitleItemIds(kind, tmdbId) {
      if (kind === 'movie') {
        const rows = await db
          .select({ id: jfMediaItems.id })
          .from(jfMediaItems)
          .where(and(eq(jfMediaItems.type, 'Movie'), eq(jfMediaItems.tmdbId, tmdbId)))
        return rows.map((row) => row.id)
      }
      const series = await findSeries(tmdbId)
      if (!series) return []
      const episodes = await db
        .select({ id: jfMediaItems.id })
        .from(jfMediaItems)
        .where(and(eq(jfMediaItems.type, 'Episode'), eq(jfMediaItems.seriesId, series.id)))
      return [series.id, ...episodes.map((row) => row.id)]
    },

    async listSeriesEpisodes(tmdbId) {
      const series = await findSeries(tmdbId)
      if (!series) return []
      const rows = await db
        .select({
          id: jfMediaItems.id,
          runtimeTicks: jfMediaItems.runtimeTicks,
          seasonNumber: jfMediaItems.seasonNumber,
          episodeNumber: jfMediaItems.episodeNumber,
        })
        .from(jfMediaItems)
        .where(and(eq(jfMediaItems.type, 'Episode'), eq(jfMediaItems.seriesId, series.id)))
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
            and(eq(jfUserPlayback.userId, userId), inArray(jfUserPlayback.itemId, itemIds.slice(start, start + CHUNK))),
          )
        states.push(...rows.map(toRecord))
      }
      return states
    },

    async saveStates(userId, states) {
      // Eight values a row, so a batch stays within D1's bound-parameter limit.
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
              lastPlayedAt: state.lastPlayedAt,
              updatedAt: state.updatedAt,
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
            },
          })
      }
    },

    async listTitleMarks(userId) {
      const rows = await db
        .select({
          type: jfMediaItems.type,
          tmdbId: jfMediaItems.tmdbId,
          seriesId: jfMediaItems.seriesId,
          itemId: jfMediaItems.id,
          played: jfUserPlayback.isPlayed,
          updatedAt: jfUserPlayback.updatedAt,
        })
        .from(jfUserPlayback)
        .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfUserPlayback.itemId))
        .where(and(eq(jfUserPlayback.userId, userId), inArray(jfMediaItems.type, ['Movie', 'Series', 'Episode'])))

      const marks: TitlePlayMarks[] = []
      for (const row of rows) {
        if (row.type === 'Movie' && row.tmdbId !== null) {
          marks.push({
            kind: 'movie',
            tmdbId: row.tmdbId,
            mark: { played: row.played, updatedAt: row.updatedAt },
            episodes: [],
            episodeCount: 0,
          })
        }
      }

      // A series counts from its own row and from its episodes' rows.
      const seriesIds = new Set<string>()
      for (const row of rows) {
        if (row.type === 'Series') seriesIds.add(row.itemId)
        if (row.type === 'Episode' && row.seriesId) seriesIds.add(row.seriesId)
      }
      const ids = [...seriesIds]
      const series: Array<{ id: string; tmdbId: number | null }> = []
      const episodeCounts = new Map<string, number>()
      for (let start = 0; start < ids.length; start += CHUNK) {
        const chunk = ids.slice(start, start + CHUNK)
        series.push(
          ...(await db
            .select({ id: jfMediaItems.id, tmdbId: jfMediaItems.tmdbId })
            .from(jfMediaItems)
            .where(inArray(jfMediaItems.id, chunk))),
        )
        const counts = await db
          .select({ seriesId: jfMediaItems.seriesId, value: count() })
          .from(jfMediaItems)
          .where(and(eq(jfMediaItems.type, 'Episode'), inArray(jfMediaItems.seriesId, chunk)))
          .groupBy(jfMediaItems.seriesId)
        for (const row of counts) if (row.seriesId) episodeCounts.set(row.seriesId, row.value)
      }
      for (const item of series) {
        if (item.tmdbId === null) continue
        const own = rows.find((row) => row.type === 'Series' && row.itemId === item.id)
        marks.push({
          kind: 'tv',
          tmdbId: item.tmdbId,
          mark: own ? { played: own.played, updatedAt: own.updatedAt } : null,
          episodes: rows
            .filter((row) => row.type === 'Episode' && row.seriesId === item.id)
            .map((row) => ({ played: row.played, updatedAt: row.updatedAt })),
          episodeCount: episodeCounts.get(item.id) ?? 0,
        })
      }
      return marks
    },

    async listInProgress(userId, limit) {
      const rows = await db
        .select({
          type: jfMediaItems.type,
          tmdbId: jfMediaItems.tmdbId,
          seriesId: jfMediaItems.seriesId,
          title: jfMediaItems.title,
          seasonNumber: jfMediaItems.seasonNumber,
          episodeNumber: jfMediaItems.episodeNumber,
          backdropPath: jfMediaItems.backdropPath,
          posterPath: jfMediaItems.posterPath,
          stillPath: jfMediaItems.stillPath,
          runtimeTicks: jfMediaItems.runtimeTicks,
          positionTicks: jfUserPlayback.positionTicks,
          isPlayed: jfUserPlayback.isPlayed,
          lastPlayedAt: sql<string>`coalesce(${jfUserPlayback.lastPlayedAt}, ${jfUserPlayback.updatedAt})`,
        })
        .from(jfUserPlayback)
        .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfUserPlayback.itemId))
        .where(
          and(
            eq(jfUserPlayback.userId, userId),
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
            tmdbId: jfMediaItems.tmdbId,
            title: jfMediaItems.title,
            backdropPath: jfMediaItems.backdropPath,
            posterPath: jfMediaItems.posterPath,
          })
          .from(jfMediaItems)
          .where(inArray(jfMediaItems.id, seriesIds.slice(start, start + CHUNK)))
        for (const item of found) series.set(item.id, item)
      }

      const items: InProgressRecord[] = []
      for (const row of rows) {
        const state = {
          positionTicks: row.positionTicks,
          isPlayed: row.isPlayed,
          runtimeTicks: row.runtimeTicks,
          lastPlayedAt: row.lastPlayedAt,
        }
        if (row.type === 'Movie') {
          if (row.tmdbId === null) continue
          items.push({
            kind: 'movie',
            tmdbId: row.tmdbId,
            seasonNumber: null,
            episodeNumber: null,
            title: row.title,
            episodeTitle: null,
            backdropPath: row.backdropPath,
            posterPath: row.posterPath,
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
          backdropPath: show.backdropPath ?? row.backdropPath,
          posterPath: show.posterPath,
          stillPath: row.stillPath,
          ...state,
        })
      }
      return items
    },
  }
}

function toRecord(row: typeof jfUserPlayback.$inferSelect): PlayStateRecord {
  return {
    itemId: row.itemId,
    positionTicks: row.positionTicks,
    isPlayed: row.isPlayed,
    playCount: row.playCount,
    lastPlayedAt: row.lastPlayedAt,
    updatedAt: row.updatedAt,
  }
}
