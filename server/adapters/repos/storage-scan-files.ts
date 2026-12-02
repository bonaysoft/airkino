import type { createDb } from '@server/db/client'
import { storageScanFiles, storages } from '@server/db/schema'
import type { StorageScanFileRecord, StorageScanFilesRepo } from '@server/usecases/ports'
import type { StorageScanFileMatch, StorageScanFileMedia } from '@shared/types'
import { and, asc, eq, isNull } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createStorageScanFilesRepo(db: Db): StorageScanFilesRepo {
  const liveStorage = and(
    eq(storages.id, storageScanFiles.storageId),
    isNull(storages.deletedAt),
    eq(storages.isEnabled, true),
  )

  return {
    async record(record) {
      const [existing] = await db
        .select({ status: storageScanFiles.status })
        .from(storageScanFiles)
        .where(and(eq(storageScanFiles.storageId, record.storageId), eq(storageScanFiles.objectKey, record.objectKey)))
        .limit(1)
      if (existing && existing.status !== 'unidentified') return false
      await db
        .insert(storageScanFiles)
        .values(toRow(record))
        .onConflictDoUpdate({
          target: [storageScanFiles.storageId, storageScanFiles.objectKey],
          set: {
            scanId: record.scanId,
            path: record.path,
            name: record.name,
            sizeBytes: record.sizeBytes,
            collectionType: record.collectionType,
            reason: record.reason,
            error: record.error,
            guessTitle: record.guess.title,
            guessYear: record.guess.year,
            guessSeason: record.guess.seasonNumber,
            guessEpisode: record.guess.episodeNumber,
            guessed: record.guessed,
            mediaJson: record.media ? JSON.stringify(record.media) : null,
            updatedAt: record.updatedAt,
          },
          setWhere: eq(storageScanFiles.status, 'unidentified'),
        })
      return true
    },

    async get(id) {
      const [row] = await db.select().from(storageScanFiles).where(eq(storageScanFiles.id, id)).limit(1)
      return row ? toRecord(row) : null
    },

    async list(input) {
      const rows = await db
        .select({ file: storageScanFiles })
        .from(storageScanFiles)
        .innerJoin(storages, liveStorage)
        .where(
          and(
            eq(storageScanFiles.status, input.status),
            input.storageId ? eq(storageScanFiles.storageId, input.storageId) : undefined,
          ),
        )
        .orderBy(asc(storageScanFiles.createdAt), asc(storageScanFiles.id))
        .limit(input.limit)
      return rows.map((row) => toRecord(row.file))
    },

    async resolve(id, patch) {
      const rows = await db
        .update(storageScanFiles)
        .set({
          status: patch.status,
          matchKind: patch.match?.kind ?? null,
          matchTmdbId: patch.match?.tmdbId ?? null,
          matchSeason: patch.match?.kind === 'tv' ? patch.match.seasonNumber : null,
          matchEpisode: patch.match?.kind === 'tv' ? patch.match.episodeNumber : null,
          updatedAt: patch.updatedAt,
        })
        .where(and(eq(storageScanFiles.id, id), eq(storageScanFiles.status, 'unidentified')))
        .returning({ id: storageScanFiles.id })
      return rows.length > 0
    },
  }
}

function toRow(record: StorageScanFileRecord): typeof storageScanFiles.$inferInsert {
  return {
    id: record.id,
    scanId: record.scanId,
    storageId: record.storageId,
    objectKey: record.objectKey,
    path: record.path,
    name: record.name,
    sizeBytes: record.sizeBytes,
    collectionType: record.collectionType,
    status: record.status,
    reason: record.reason,
    error: record.error,
    guessTitle: record.guess.title,
    guessYear: record.guess.year,
    guessSeason: record.guess.seasonNumber,
    guessEpisode: record.guess.episodeNumber,
    guessed: record.guessed,
    mediaJson: record.media ? JSON.stringify(record.media) : null,
    matchKind: record.match?.kind ?? null,
    matchTmdbId: record.match?.tmdbId ?? null,
    matchSeason: record.match?.kind === 'tv' ? record.match.seasonNumber : null,
    matchEpisode: record.match?.kind === 'tv' ? record.match.episodeNumber : null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function toRecord(row: typeof storageScanFiles.$inferSelect): StorageScanFileRecord {
  return {
    id: row.id,
    scanId: row.scanId,
    storageId: row.storageId,
    objectKey: row.objectKey,
    path: row.path,
    name: row.name,
    sizeBytes: row.sizeBytes,
    collectionType: row.collectionType,
    status: row.status,
    reason: row.reason,
    error: row.error,
    guess: {
      title: row.guessTitle,
      year: row.guessYear,
      seasonNumber: row.guessSeason,
      episodeNumber: row.guessEpisode,
    },
    guessed: row.guessed,
    media: row.mediaJson ? (JSON.parse(row.mediaJson) as StorageScanFileMedia) : null,
    match: toMatch(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function toMatch(row: typeof storageScanFiles.$inferSelect): StorageScanFileMatch | null {
  if (row.matchKind === null || row.matchTmdbId === null) return null
  if (row.matchKind === 'movie') return { kind: 'movie', tmdbId: row.matchTmdbId }
  return {
    kind: 'tv',
    tmdbId: row.matchTmdbId,
    seasonNumber: row.matchSeason ?? 1,
    episodeNumber: row.matchEpisode ?? 1,
  }
}
