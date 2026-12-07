import { storages, storageUnidentifiedFiles } from '@server/db/schema'
import type { StorageScanFileMatch } from '@shared/types/library'
import type { StorageScanFileMedia } from '@shared/types/storage'
import { and, asc, count, eq, isNull } from 'drizzle-orm'
import type { StorageScanFileRecord, UnidentifiedFilesRepo } from '../ports'
import type { Db } from './jf'

const live = isNull(storageUnidentifiedFiles.deletedAt)

export function createUnidentifiedFilesRepo(db: Db): UnidentifiedFilesRepo {
  const liveStorage = and(
    eq(storages.id, storageUnidentifiedFiles.storageId),
    isNull(storages.deletedAt),
    eq(storages.isEnabled, true),
  )

  return {
    async record(record) {
      const [existing] = await db
        .select({ status: storageUnidentifiedFiles.status })
        .from(storageUnidentifiedFiles)
        .where(
          and(
            eq(storageUnidentifiedFiles.storageId, record.storageId),
            eq(storageUnidentifiedFiles.objectKey, record.objectKey),
            live,
          ),
        )
        .limit(1)
      if (existing && existing.status !== 'unidentified') return false
      await db
        .insert(storageUnidentifiedFiles)
        .values(toRow(record))
        .onConflictDoUpdate({
          target: [storageUnidentifiedFiles.storageId, storageUnidentifiedFiles.objectKey],
          targetWhere: live,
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
            isGuessed: record.guessed,
            mediaJson: record.media ? JSON.stringify(record.media) : null,
            updatedAt: record.updatedAt,
          },
          setWhere: eq(storageUnidentifiedFiles.status, 'unidentified'),
        })
      return true
    },

    async get(id) {
      const [row] = await db
        .select()
        .from(storageUnidentifiedFiles)
        .where(and(eq(storageUnidentifiedFiles.id, id), live))
        .limit(1)
      return row ? toRecord(row) : null
    },

    async list(input) {
      const where = and(
        eq(storageUnidentifiedFiles.status, input.status),
        live,
        input.storageId ? eq(storageUnidentifiedFiles.storageId, input.storageId) : undefined,
      )
      const [rows, [{ total } = { total: 0 }]] = await Promise.all([
        db
          .select({ file: storageUnidentifiedFiles })
          .from(storageUnidentifiedFiles)
          .innerJoin(storages, liveStorage)
          .where(where)
          .orderBy(asc(storageUnidentifiedFiles.createdAt), asc(storageUnidentifiedFiles.id))
          .limit(input.limit)
          .offset(input.offset),
        db.select({ total: count() }).from(storageUnidentifiedFiles).innerJoin(storages, liveStorage).where(where),
      ])
      return { items: rows.map((row) => toRecord(row.file)), total }
    },

    async countByStorage(status) {
      const rows = await db
        .select({ storageId: storageUnidentifiedFiles.storageId, total: count() })
        .from(storageUnidentifiedFiles)
        .innerJoin(storages, liveStorage)
        .where(and(eq(storageUnidentifiedFiles.status, status), live))
        .groupBy(storageUnidentifiedFiles.storageId)
      return Object.fromEntries(rows.map((row) => [row.storageId, row.total]))
    },

    async resolve(id, patch) {
      const rows = await db
        .update(storageUnidentifiedFiles)
        .set({
          status: patch.status,
          matchKind: patch.match?.kind ?? null,
          matchTmdbId: patch.match?.tmdbId ?? null,
          matchSeason: patch.match?.kind === 'tv' ? patch.match.seasonNumber : null,
          matchEpisode: patch.match?.kind === 'tv' ? patch.match.episodeNumber : null,
          updatedAt: patch.updatedAt,
        })
        .where(and(eq(storageUnidentifiedFiles.id, id), eq(storageUnidentifiedFiles.status, 'unidentified'), live))
        .returning({ id: storageUnidentifiedFiles.id })
      return rows.length > 0
    },
  }
}

function toRow(record: StorageScanFileRecord): typeof storageUnidentifiedFiles.$inferInsert {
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
    isGuessed: record.guessed,
    mediaJson: record.media ? JSON.stringify(record.media) : null,
    matchKind: record.match?.kind ?? null,
    matchTmdbId: record.match?.tmdbId ?? null,
    matchSeason: record.match?.kind === 'tv' ? record.match.seasonNumber : null,
    matchEpisode: record.match?.kind === 'tv' ? record.match.episodeNumber : null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function toRecord(row: typeof storageUnidentifiedFiles.$inferSelect): StorageScanFileRecord {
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
    guessed: row.isGuessed,
    media: row.mediaJson ? (JSON.parse(row.mediaJson) as StorageScanFileMedia) : null,
    match: toMatch(row),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function toMatch(row: typeof storageUnidentifiedFiles.$inferSelect): StorageScanFileMatch | null {
  if (row.matchKind === null || row.matchTmdbId === null) return null
  if (row.matchKind === 'movie') return { kind: 'movie', tmdbId: row.matchTmdbId }
  return {
    kind: 'tv',
    tmdbId: row.matchTmdbId,
    seasonNumber: row.matchSeason ?? 1,
    episodeNumber: row.matchEpisode ?? 1,
  }
}
