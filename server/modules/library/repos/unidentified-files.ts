import { storages, unidentifiedFiles } from '@server/db/schema'
import type { StorageScanFileMatch } from '@shared/types/library'
import type { StorageScanFileMedia } from '@shared/types/storage'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { StorageScanFileRecord, UnidentifiedFilesRepo } from '../ports'
import type { Db } from './jf'

const live = isNull(unidentifiedFiles.deletedAt)

export function createUnidentifiedFilesRepo(db: Db): UnidentifiedFilesRepo {
  const liveStorage = and(
    eq(storages.id, unidentifiedFiles.storageId),
    isNull(storages.deletedAt),
    eq(storages.isEnabled, true),
  )

  return {
    async record(record) {
      const [existing] = await db
        .select({ status: unidentifiedFiles.status })
        .from(unidentifiedFiles)
        .where(
          and(
            eq(unidentifiedFiles.storageId, record.storageId),
            eq(unidentifiedFiles.objectKey, record.objectKey),
            live,
          ),
        )
        .limit(1)
      if (existing && existing.status !== 'unidentified') return false
      await db
        .insert(unidentifiedFiles)
        .values(toRow(record))
        .onConflictDoUpdate({
          target: [unidentifiedFiles.storageId, unidentifiedFiles.objectKey],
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
          setWhere: eq(unidentifiedFiles.status, 'unidentified'),
        })
      return true
    },

    async get(id) {
      const [row] = await db
        .select()
        .from(unidentifiedFiles)
        .where(and(eq(unidentifiedFiles.id, id), live))
        .limit(1)
      return row ? toRecord(row) : null
    },

    async list(input) {
      const rows = await db
        .select({ file: unidentifiedFiles })
        .from(unidentifiedFiles)
        .innerJoin(storages, liveStorage)
        .where(
          and(
            eq(unidentifiedFiles.status, input.status),
            live,
            input.storageId ? eq(unidentifiedFiles.storageId, input.storageId) : undefined,
          ),
        )
        .orderBy(asc(unidentifiedFiles.createdAt), asc(unidentifiedFiles.id))
        .limit(input.limit)
      return rows.map((row) => toRecord(row.file))
    },

    async resolve(id, patch) {
      const rows = await db
        .update(unidentifiedFiles)
        .set({
          status: patch.status,
          matchKind: patch.match?.kind ?? null,
          matchTmdbId: patch.match?.tmdbId ?? null,
          matchSeason: patch.match?.kind === 'tv' ? patch.match.seasonNumber : null,
          matchEpisode: patch.match?.kind === 'tv' ? patch.match.episodeNumber : null,
          updatedAt: patch.updatedAt,
        })
        .where(and(eq(unidentifiedFiles.id, id), eq(unidentifiedFiles.status, 'unidentified'), live))
        .returning({ id: unidentifiedFiles.id })
      return rows.length > 0
    },
  }
}

function toRow(record: StorageScanFileRecord): typeof unidentifiedFiles.$inferInsert {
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

function toRecord(row: typeof unidentifiedFiles.$inferSelect): StorageScanFileRecord {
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

function toMatch(row: typeof unidentifiedFiles.$inferSelect): StorageScanFileMatch | null {
  if (row.matchKind === null || row.matchTmdbId === null) return null
  if (row.matchKind === 'movie') return { kind: 'movie', tmdbId: row.matchTmdbId }
  return {
    kind: 'tv',
    tmdbId: row.matchTmdbId,
    seasonNumber: row.matchSeason ?? 1,
    episodeNumber: row.matchEpisode ?? 1,
  }
}
