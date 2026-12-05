import type { createDb } from '@server/db/client'
import { musicArtworks } from '@server/db/schema'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type { MusicArtworkRecord, MusicArtworkRepo } from '@server/usecases/ports'
import { and, inArray, isNull, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

// D1 binds at most 100 parameters per statement; each inserted row binds 10 columns.
const FIND_CHUNK = 90
const SAVE_CHUNK = 9
const live = isNull(musicArtworks.deletedAt)

export function createMusicArtworkRepo(db: Db): MusicArtworkRepo {
  return {
    async find(keys) {
      const found = new Map<string, MusicArtworkRecord>()
      const unique = [...new Set(keys)]
      for (let start = 0; start < unique.length; start += FIND_CHUNK) {
        const rows = await db
          .select()
          .from(musicArtworks)
          .where(and(live, inArray(musicArtworks.subjectKey, unique.slice(start, start + FIND_CHUNK))))
        for (const row of rows) {
          found.set(row.subjectKey, {
            subjectKey: row.subjectKey,
            status: row.status,
            imageUrl: row.imageUrl,
            thumbnailUrl: row.thumbnailUrl,
            checkedAt: row.checkedAt,
            expiresAt: row.expiresAt,
          })
        }
      }
      return found
    },

    async save(records, now) {
      const unique = [...new Map(records.map((record) => [record.subjectKey, record])).values()]
      if (unique.length === 0) return
      const writes = []
      for (let start = 0; start < unique.length; start += SAVE_CHUNK) {
        writes.push(
          db
            .insert(musicArtworks)
            .values(
              unique.slice(start, start + SAVE_CHUNK).map((record) => ({
                id: generateUuidV7(now),
                subjectKey: record.subjectKey,
                status: record.status,
                imageUrl: record.imageUrl,
                thumbnailUrl: record.thumbnailUrl,
                checkedAt: record.checkedAt,
                expiresAt: record.expiresAt,
                createdAt: now,
                updatedAt: now,
                deletedAt: null,
              })),
            )
            .onConflictDoUpdate({
              target: musicArtworks.subjectKey,
              targetWhere: live,
              set: {
                status: sql`excluded.status`,
                imageUrl: sql`excluded.image_url`,
                thumbnailUrl: sql`excluded.thumbnail_url`,
                checkedAt: sql`excluded.checked_at`,
                expiresAt: sql`excluded.expires_at`,
                updatedAt: sql`excluded.updated_at`,
              },
            }),
        )
      }
      const [first, ...rest] = writes
      if (first) await db.batch([first, ...rest])
    },
  }
}
