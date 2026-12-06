import { jfMediaSubtitles } from '@server/db/schema'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { SubtitleRecord, SubtitlesRepo } from '../ports'
import type { Db } from './jf'

/** Subtitle files the catalog linked to a video file. */
export function createSubtitlesRepo(db: Db): SubtitlesRepo {
  return {
    async listForFile(fileId) {
      const rows = await db
        .select()
        .from(jfMediaSubtitles)
        .where(and(eq(jfMediaSubtitles.fileId, fileId), isNull(jfMediaSubtitles.deletedAt)))
        .orderBy(asc(jfMediaSubtitles.language), asc(jfMediaSubtitles.fileName))
      return rows.map(toRecord)
    },

    async get(id) {
      const [row] = await db
        .select()
        .from(jfMediaSubtitles)
        .where(and(eq(jfMediaSubtitles.id, id), isNull(jfMediaSubtitles.deletedAt)))
        .limit(1)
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
