import { jfMediaFiles, jfMediaItems, mediaFileRevisions, storageUnidentifiedFiles } from '@server/db/schema'
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { LibraryCatalog } from '../ports'
import { chunks, type Db, liveItem } from './jf'

type Revisions = Required<Pick<LibraryCatalog, 'markUnchangedSeen' | 'rememberRevisions'>>
type Entries = Parameters<Revisions['rememberRevisions']>[1]

function candidates(db: Db, storageId: string, entries: Entries) {
  const fileId = sql<string>`json_extract(entry.value, '$.fileId')`
  const updatedAt = sql<number>`json_extract(entry.value, '$.updatedAt')`
  return db
    .select({
      fileId: jfMediaFiles.id,
      revision: sql<
        string | null
      >`case when ${storageUnidentifiedFiles.id} is null then json_extract(entry.value, '$.revision') end`.as(
        'candidate_revision',
      ),
    })
    .from(sql`json_each(${JSON.stringify(entries)}) as entry`)
    .crossJoin(jfMediaFiles)
    .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaFiles.itemId))
    .leftJoin(
      storageUnidentifiedFiles,
      and(
        eq(storageUnidentifiedFiles.storageId, jfMediaFiles.storageId),
        eq(storageUnidentifiedFiles.objectKey, jfMediaFiles.remoteId),
        eq(storageUnidentifiedFiles.status, 'unidentified'),
        isNull(storageUnidentifiedFiles.deletedAt),
      ),
    )
    .where(
      and(
        eq(jfMediaFiles.storageId, storageId),
        eq(jfMediaFiles.remoteId, sql`json_extract(entry.value, '$.key')`),
        isNull(jfMediaFiles.deletedAt),
        liveItem,
        or(isNull(fileId), eq(jfMediaFiles.id, fileId)),
        or(isNull(updatedAt), eq(jfMediaFiles.updatedAt, updatedAt)),
      ),
    )
    .as('candidates')
}

export function createMediaFileRevisions(db: Db): Revisions {
  return {
    async markUnchangedSeen(storageId, entries, seenAt) {
      const seen = new Set<string>()
      for (const chunk of chunks(entries)) {
        const files = candidates(db, storageId, chunk)
        const hits = db
          .select({ id: files.fileId })
          .from(files)
          .innerJoin(
            mediaFileRevisions,
            and(
              eq(mediaFileRevisions.fileId, files.fileId),
              eq(mediaFileRevisions.revision, files.revision),
              isNull(mediaFileRevisions.deletedAt),
            ),
          )
        const rows =
          seenAt === null
            ? await db.select({ key: jfMediaFiles.remoteId }).from(jfMediaFiles).where(inArray(jfMediaFiles.id, hits))
            : await db
                .update(jfMediaFiles)
                .set({ updatedAt: sql`max(${jfMediaFiles.updatedAt}, ${seenAt})` })
                .where(inArray(jfMediaFiles.id, hits))
                .returning({ key: jfMediaFiles.remoteId })
        for (const row of rows) seen.add(row.key)
      }
      return seen
    },

    async rememberRevisions(storageId, entries) {
      const now = Date.now()
      for (const chunk of chunks(entries)) {
        const files = candidates(db, storageId, chunk)
        await db
          .insert(mediaFileRevisions)
          .select(
            db
              .select({
                fileId: files.fileId,
                revision: files.revision,
                createdAt: sql<number>`${now}`.as('created_at'),
                updatedAt: sql<number>`${now}`.as('updated_at'),
                deletedAt: sql<null>`null`.as('deleted_at'),
              })
              .from(files)
              .where(sql`true`),
          )
          .onConflictDoUpdate({
            target: mediaFileRevisions.fileId,
            set: { revision: sql`excluded.revision`, updatedAt: now, deletedAt: null },
          })
      }
    },
  }
}
