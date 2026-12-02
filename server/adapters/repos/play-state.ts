import type { createDb } from '@server/db/client'
import { jfMediaItems, jfUserPlayback } from '@server/db/schema'
import type { PlayStateRecord, PlayStateRepo, TitlePlayMarks } from '@server/usecases/ports'
import { and, count, eq, inArray, sql } from 'drizzle-orm'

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
