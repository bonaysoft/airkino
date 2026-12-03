import type { createDb } from '@server/db/client'
import { musicArtwork } from '@server/db/schema'
import type { MusicArtworkRecord, MusicArtworkRepo } from '@server/usecases/ports'
import { inArray, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

// D1 binds at most 100 parameters to a statement; a saved row takes four.
const FIND_CHUNK = 90
const SAVE_CHUNK = 20

export function createMusicArtworkRepo(db: Db): MusicArtworkRepo {
  return {
    async find(keys) {
      const found = new Map<string, MusicArtworkRecord>()
      const unique = [...new Set(keys)]
      for (let start = 0; start < unique.length; start += FIND_CHUNK) {
        const rows = await db
          .select()
          .from(musicArtwork)
          .where(inArray(musicArtwork.key, unique.slice(start, start + FIND_CHUNK)))
        for (const row of rows) found.set(row.key, row)
      }
      return found
    },

    async save(records) {
      const unique = [...new Map(records.map((record) => [record.key, record])).values()]
      for (let start = 0; start < unique.length; start += SAVE_CHUNK) {
        await db
          .insert(musicArtwork)
          .values(unique.slice(start, start + SAVE_CHUNK))
          .onConflictDoUpdate({
            target: musicArtwork.key,
            set: {
              imageUrl: sql`excluded.image_url`,
              thumbnailUrl: sql`excluded.thumbnail_url`,
              checkedAt: sql`excluded.checked_at`,
            },
          })
      }
    },
  }
}
