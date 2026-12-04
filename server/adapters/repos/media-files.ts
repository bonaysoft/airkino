import type { createDb } from '@server/db/client'
import { downloads, downloadUploads, jfMediaItems, type MediaFileRow, mediaFiles, storages } from '@server/db/schema'
import type { ArchivedFile } from '@server/domain/media-file'
import type { IndexedTitle, MediaFileQuery, MediaFileRecord, MediaFilesRepo } from '@server/usecases/ports'
import type { MediaFileQuality } from '@shared/types'
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  max,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createMediaFilesRepo(db: Db): MediaFilesRepo {
  return {
    async create(record) {
      const rows = await db
        .insert(mediaFiles)
        .values({
          id: record.id,
          tmdbId: record.tmdbId,
          imdbId: record.imdbId,
          mediaType: record.mediaType,
          seasonNumber: record.seasonNumber,
          episodeNumber: record.episodeNumber,
          storageId: record.storageId,
          objectKey: record.objectKey,
          fileName: record.fileName,
          sizeBytes: record.sizeBytes,
          qualityJson: JSON.stringify(record.quality),
          infoHash: record.infoHash,
          fileIdx: record.fileIdx,
          downloadId: record.downloadId,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoNothing()
        .returning({ id: mediaFiles.id })
      return rows.length === 1
    },

    async list(input) {
      const where = and(isNull(mediaFiles.deletedAt), ...filters(input))
      const [rows, totals] = await Promise.all([
        db
          .select()
          .from(mediaFiles)
          .where(where)
          .orderBy(desc(mediaFiles.createdAt), asc(mediaFiles.id))
          .limit(input.pageSize)
          .offset((input.page - 1) * input.pageSize),
        db.select({ total: count() }).from(mediaFiles).where(where),
      ])
      return { items: rows.map(toMediaFileRecord), total: totals[0]?.total ?? 0 }
    },

    async get(id) {
      const rows = await db
        .select()
        .from(mediaFiles)
        .where(and(eq(mediaFiles.id, id), isNull(mediaFiles.deletedAt)))
        .limit(1)
      return rows[0] ? toMediaFileRecord(rows[0]) : null
    },

    async listByTitles(mediaType, tmdbIds, seasonNumber) {
      if (tmdbIds.length === 0) return []
      const rows = await db
        .select()
        .from(mediaFiles)
        .where(
          and(
            isNull(mediaFiles.deletedAt),
            eq(mediaFiles.mediaType, mediaType),
            // Bind the ID list once so large libraries stay within D1's 100-parameter limit.
            sql`${mediaFiles.tmdbId} IN (SELECT value FROM json_each(${JSON.stringify(tmdbIds)}))`,
            seasonNumber === undefined ? undefined : eq(mediaFiles.seasonNumber, seasonNumber),
          ),
        )
        .orderBy(asc(mediaFiles.tmdbId), asc(mediaFiles.episodeNumber), asc(mediaFiles.id))
      return rows.map(toMediaFileRecord)
    },

    async countSeriesEpisodes(tmdbIds) {
      if (tmdbIds.length === 0) return []
      const rows = await db
        .select({
          tmdbId: mediaFiles.tmdbId,
          seasonNumber: mediaFiles.seasonNumber,
          episodeCount: countDistinct(mediaFiles.episodeNumber),
        })
        .from(mediaFiles)
        .where(
          and(
            isNull(mediaFiles.deletedAt),
            eq(mediaFiles.mediaType, 'series'),
            inArray(mediaFiles.tmdbId, [...tmdbIds]),
            isNotNull(mediaFiles.seasonNumber),
          ),
        )
        .groupBy(mediaFiles.tmdbId, mediaFiles.seasonNumber)
        .orderBy(asc(mediaFiles.tmdbId), asc(mediaFiles.seasonNumber))
      return rows.map((row) => ({
        tmdbId: row.tmdbId,
        seasonNumber: row.seasonNumber as number,
        episodeCount: row.episodeCount,
      }))
    },

    async listTitles() {
      // One row per title: the newest file's time, and the catalog's film or series item when
      // the built-in Jellyfin catalog has ingested it (one item per TMDB id and type).
      const rows = await db
        .select({
          mediaType: mediaFiles.mediaType,
          tmdbId: mediaFiles.tmdbId,
          addedAt: max(mediaFiles.createdAt),
          title: max(jfMediaItems.title),
          originalTitle: max(jfMediaItems.originalTitle),
          overview: max(jfMediaItems.overview),
          year: max(jfMediaItems.year),
          rating: max(jfMediaItems.communityRating),
          genresJson: max(jfMediaItems.genresJson),
          posterPath: max(jfMediaItems.posterPath),
          backdropPath: max(jfMediaItems.backdropPath),
        })
        .from(mediaFiles)
        .innerJoin(
          storages,
          and(eq(storages.id, mediaFiles.storageId), eq(storages.isEnabled, true), isNull(storages.deletedAt)),
        )
        .leftJoin(
          jfMediaItems,
          and(
            eq(jfMediaItems.tmdbId, mediaFiles.tmdbId),
            or(
              and(eq(mediaFiles.mediaType, 'movie'), eq(jfMediaItems.type, 'Movie')),
              and(eq(mediaFiles.mediaType, 'series'), eq(jfMediaItems.type, 'Series')),
            ),
          ),
        )
        .where(isNull(mediaFiles.deletedAt))
        .groupBy(mediaFiles.mediaType, mediaFiles.tmdbId)
      return rows.map(
        (row): IndexedTitle => ({
          mediaType: row.mediaType,
          tmdbId: row.tmdbId,
          addedAt: row.addedAt ?? 0,
          catalog: row.title
            ? {
                title: row.title,
                originalTitle: row.originalTitle,
                overview: row.overview,
                year: row.year,
                rating: row.rating,
                genres: parseGenres(row.genresJson),
                posterPath: row.posterPath,
                backdropPath: row.backdropPath,
              }
            : null,
        }),
      )
    },

    async listUnindexedArchivedFiles(limit) {
      const rows = await db
        .select({
          downloadId: downloads.id,
          mediaKey: downloads.resourceKey,
          specJson: downloads.specJson,
          infoHash: downloads.infoHash,
          storageId: downloadUploads.storageId,
          objectKey: downloadUploads.objectKey,
          fileName: downloadUploads.fileName,
          contentType: downloadUploads.contentType,
          sizeBytes: downloadUploads.totalBytes,
          fileIdx: downloadUploads.fileIdx,
        })
        .from(downloadUploads)
        .innerJoin(downloads, eq(downloads.id, downloadUploads.downloadId))
        .leftJoin(
          mediaFiles,
          and(
            eq(mediaFiles.storageId, downloadUploads.storageId),
            eq(mediaFiles.objectKey, downloadUploads.objectKey),
            isNull(mediaFiles.deletedAt),
          ),
        )
        .where(
          and(
            eq(downloadUploads.status, 'completed'),
            isNull(downloadUploads.deletedAt),
            eq(downloads.resourceKind, 'release'),
            or(like(downloads.resourceKey, 'tmdb:movie:%'), like(downloads.resourceKey, 'tmdb:tv:%')),
            isNull(mediaFiles.id),
          ),
        )
        .orderBy(asc(downloadUploads.completedAt), asc(downloadUploads.id))
        .limit(limit)
      return rows.map(
        ({ specJson, ...row }): ArchivedFile => ({
          ...row,
          releaseTitle: (JSON.parse(specJson) as { title?: string }).title ?? null,
        }),
      )
    },
  }
}

function parseGenres(json: string | null): string[] {
  if (!json) return []
  try {
    const parsed: unknown = JSON.parse(json)
    return Array.isArray(parsed) ? parsed.filter((genre): genre is string => typeof genre === 'string') : []
  } catch {
    return []
  }
}

function filters(query: MediaFileQuery): SQL[] {
  const conditions: SQL[] = []
  if (query.tmdbId !== undefined) conditions.push(eq(mediaFiles.tmdbId, query.tmdbId))
  if (query.mediaType !== undefined) conditions.push(eq(mediaFiles.mediaType, query.mediaType))
  if (query.imdbId !== undefined) conditions.push(eq(mediaFiles.imdbId, query.imdbId))
  if (query.seasonNumber !== undefined) conditions.push(eq(mediaFiles.seasonNumber, query.seasonNumber))
  if (query.episodeNumber !== undefined) conditions.push(eq(mediaFiles.episodeNumber, query.episodeNumber))
  return conditions
}

export function toMediaFileRecord(row: MediaFileRow): MediaFileRecord {
  return {
    id: row.id,
    tmdbId: row.tmdbId,
    imdbId: row.imdbId,
    mediaType: row.mediaType,
    seasonNumber: row.seasonNumber,
    episodeNumber: row.episodeNumber,
    storageId: row.storageId,
    objectKey: row.objectKey,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    quality: JSON.parse(row.qualityJson) as MediaFileQuality,
    infoHash: row.infoHash,
    fileIdx: row.fileIdx,
    downloadId: row.downloadId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
