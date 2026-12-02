import type { createDb } from '@server/db/client'
import { jfMediaFiles, jfMediaSubtitles } from '@server/db/schema'
import type { SubtitleRecord, SubtitlesRepo } from '@server/usecases/ports'
import { and, asc, eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

/** Subtitle files the built-in Jellyfin server's catalogue linked to a video. */
export function createSubtitlesRepo(db: Db): SubtitlesRepo {
  return {
    async listForVideo(storageId, objectKey) {
      const rows = await db
        .select({ subtitle: jfMediaSubtitles })
        .from(jfMediaSubtitles)
        .innerJoin(jfMediaFiles, eq(jfMediaFiles.id, jfMediaSubtitles.mediaFileId))
        .where(and(eq(jfMediaFiles.storageId, storageId), eq(jfMediaFiles.remotePath, objectKey)))
        .orderBy(asc(jfMediaSubtitles.language), asc(jfMediaSubtitles.fileName))
      return rows.map((row) => toRecord(row.subtitle))
    },

    async get(id) {
      const [row] = await db.select().from(jfMediaSubtitles).where(eq(jfMediaSubtitles.id, id)).limit(1)
      return row ? toRecord(row) : null
    },
  }
}

function toRecord(row: typeof jfMediaSubtitles.$inferSelect): SubtitleRecord {
  return {
    id: row.id,
    storageId: row.storageId,
    remoteId: row.remoteId,
    fileName: row.fileName,
    language: row.language,
    displayTitle: row.displayTitle,
    codec: row.codec,
    isDefault: row.isDefault,
    isForced: row.isForced,
  }
}
