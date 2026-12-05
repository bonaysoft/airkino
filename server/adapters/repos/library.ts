import type { createDb } from '@server/db/client'
import { type LibraryItem, library, mediaFiles, storages } from '@server/db/schema'
import type { LibraryRecord, LibraryRepo } from '@server/usecases/ports'
import type { LibraryPageInput } from '@shared/types'
import { and, asc, count, desc, eq, exists, inArray, isNotNull, isNull, or, type SQL } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createLibraryRepo(db: Db): LibraryRepo {
  return {
    async get(userId, mediaKey) {
      const rows = await db
        .select()
        .from(library)
        .where(and(eq(library.userId, userId), eq(library.mediaKey, mediaKey)))
        .limit(1)
      return rows[0] ?? null
    },

    async listAll(userId) {
      return db.select().from(library).where(eq(library.userId, userId))
    },

    async listAllActiveCalendarTitles() {
      const rows = await db
        .selectDistinct({
          mediaKey: library.mediaKey,
          kind: library.kind,
          tmdbId: library.tmdbId,
        })
        .from(library)
        .where(
          and(
            inArray(library.kind, ['movie', 'tv']),
            isNotNull(library.tmdbId),
            or(isNotNull(library.savedAt), isNotNull(library.watchedAt)),
          ),
        )
      return rows.flatMap((row) =>
        (row.kind === 'movie' || row.kind === 'tv') && row.tmdbId
          ? [{ mediaKey: row.mediaKey, kind: row.kind, tmdbId: row.tmdbId }]
          : [],
      )
    },

    async listPage(userId, filter, page, pageSize) {
      const where = libraryWhere(db, userId, filter)
      const order = filter.orderBy?.endsWith('asc') ? asc : desc
      const column = filter.orderBy?.startsWith('savedAt')
        ? library.savedAt
        : filter.orderBy?.startsWith('watchedAt')
          ? library.watchedAt
          : library.updatedAt
      const totalRows = await db.select({ value: count() }).from(library).where(where)
      const total = totalRows[0]?.value ?? 0
      const rows = await db
        .select()
        .from(library)
        .where(where)
        .orderBy(order(column), asc(library.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize)
      return { rows, total }
    },

    async insert(record: LibraryRecord) {
      await db.insert(library).values(record as LibraryItem)
    },

    async setStates(userId, mediaKey, patch) {
      const rows = await db
        .update(library)
        .set(patch)
        .where(and(eq(library.userId, userId), eq(library.mediaKey, mediaKey)))
        .returning()
      return rows[0] ?? null
    },

    async delete(userId, mediaKey) {
      const rows = await db
        .delete(library)
        .where(and(eq(library.userId, userId), eq(library.mediaKey, mediaKey)))
        .returning({ id: library.id })
      return rows.length > 0
    },
  }
}

function libraryWhere(
  db: Db,
  userId: string,
  { kind, status, onlyInLibrary }: Pick<LibraryPageInput, 'kind' | 'status' | 'onlyInLibrary'>,
): SQL {
  const filters: SQL[] = [eq(library.userId, userId)]

  if (kind === 'movie' || kind === 'tv') {
    filters.push(eq(library.kind, kind))
  } else {
    filters.push(inArray(library.kind, ['movie', 'tv']))
  }

  if (status === 'watched') {
    filters.push(isNotNull(library.watchedAt))
  } else if (status === 'unwatched' || status === 'saved') {
    filters.push(isNotNull(library.savedAt), isNull(library.watchedAt))
  }

  if (onlyInLibrary) {
    const files = db
      .select({ id: mediaFiles.id })
      .from(mediaFiles)
      .leftJoin(storages, eq(storages.id, mediaFiles.storageId))
      .where(
        and(
          eq(mediaFiles.tmdbId, library.tmdbId),
          isNull(mediaFiles.deletedAt),
          or(
            and(
              eq(library.kind, 'movie'),
              eq(mediaFiles.mediaType, 'movie'),
              eq(storages.isEnabled, true),
              isNull(storages.deletedAt),
            ),
            and(eq(library.kind, 'tv'), eq(mediaFiles.mediaType, 'series'), isNotNull(mediaFiles.seasonNumber)),
          ),
        ),
      )
    filters.push(exists(files))
  }
  return and(...filters) as SQL
}
