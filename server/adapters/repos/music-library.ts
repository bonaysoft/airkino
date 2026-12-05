import type { createDb } from '@server/db/client'
import {
  downloads,
  downloadUploads,
  type MusicLibraryAlbumRow,
  type MusicLibraryFileRow,
  musicCollections,
  musicLibraryAlbums,
  musicLibraryFiles,
  musicTracks,
  storages,
} from '@server/db/schema'
import type { ArchivedFile } from '@server/domain/media-file'
import type { AlbumTrack } from '@server/domain/music-file'
import type {
  MusicLibraryAlbumRecord,
  MusicLibraryFileRecord,
  MusicLibraryRepo,
  MusicLibraryTrackRow,
} from '@server/usecases/ports'
import { and, asc, desc, eq, exists, isNotNull, isNull, like, lte, or } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createMusicLibraryRepo(db: Db): MusicLibraryRepo {
  return {
    listSavedAlbumsDueForCover(now, limit) {
      return db
        .select({ id: musicCollections.id, albumKey: musicCollections.externalId })
        .from(musicCollections)
        .where(
          and(
            eq(musicCollections.kind, 'album'),
            eq(musicCollections.provider, 'musicbrainz'),
            isNotNull(musicCollections.libraryAddedAt),
            lte(musicCollections.coverRetryAt, now),
          ),
        )
        .orderBy(asc(musicCollections.coverRetryAt), asc(musicCollections.id))
        .limit(limit)
    },
    async updateSavedAlbumCover(id, coverUrl, coverRetryAt) {
      await db.update(musicCollections).set({ coverUrl, coverRetryAt }).where(eq(musicCollections.id, id))
    },
    listAlbumsDueForCover(now, limit) {
      const held = db
        .select({ id: musicLibraryFiles.id })
        .from(musicLibraryFiles)
        .innerJoin(storages, eq(storages.id, musicLibraryFiles.storageId))
        .where(
          and(
            eq(musicLibraryFiles.albumId, musicLibraryAlbums.id),
            isNull(musicLibraryFiles.deletedAt),
            eq(storages.isEnabled, true),
            isNull(storages.deletedAt),
          ),
        )
      return db
        .select({ id: musicLibraryAlbums.id, albumKey: musicLibraryAlbums.albumKey })
        .from(musicLibraryAlbums)
        .where(and(lte(musicLibraryAlbums.coverRetryAt, now), exists(held)))
        .orderBy(asc(musicLibraryAlbums.coverRetryAt), asc(musicLibraryAlbums.id))
        .limit(limit)
    },
    async updateAlbumCover(id, coverUrl, coverRetryAt) {
      await db.update(musicLibraryAlbums).set({ coverUrl, coverRetryAt }).where(eq(musicLibraryAlbums.id, id))
    },
    async upsertAlbum(album, now) {
      const [row] = await db
        .insert(musicLibraryAlbums)
        .values({
          id: crypto.randomUUID(),
          albumKey: album.albumKey,
          requestedKey: album.requestedKey,
          title: album.title,
          artist: album.artist,
          artistKey: album.artistKey,
          releaseYear: album.releaseYear,
          coverUrl: album.coverUrl,
          coverRetryAt: album.coverRetryAt,
          genresJson: JSON.stringify(album.genres),
          tracksJson: JSON.stringify(album.tracks),
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: musicLibraryAlbums.albumKey,
          set: {
            requestedKey: album.requestedKey ?? undefined,
            title: album.title,
            artist: album.artist,
            artistKey: album.artistKey,
            releaseYear: album.releaseYear,
            coverUrl: album.coverUrl ?? undefined,
            coverRetryAt: album.coverRetryAt || undefined,
            genresJson: JSON.stringify(album.genres),
            tracksJson: JSON.stringify(album.tracks),
            updatedAt: now,
          },
        })
        .returning()
      return toAlbum(row)
    },

    async createFile(record) {
      const rows = await db
        .insert(musicLibraryFiles)
        .values({ ...record, deletedAt: null })
        .onConflictDoNothing()
        .returning({ id: musicLibraryFiles.id })
      return rows.length > 0
    },

    async findAlbum(albumKey) {
      const [row] = await db
        .select()
        .from(musicLibraryAlbums)
        .where(or(eq(musicLibraryAlbums.albumKey, albumKey), eq(musicLibraryAlbums.requestedKey, albumKey)))
      return row ? toAlbum(row) : null
    },

    async getFile(id) {
      const [row] = await tracks(db, eq(musicLibraryFiles.id, id))
      return row ?? null
    },

    listTracks(albumKey, recordingKey) {
      return tracks(
        db,
        and(
          albumKey
            ? or(eq(musicLibraryAlbums.albumKey, albumKey), eq(musicLibraryAlbums.requestedKey, albumKey))
            : undefined,
          recordingKey ? eq(musicLibraryFiles.recordingKey, recordingKey) : undefined,
        ),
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
          musicLibraryFiles,
          and(
            eq(musicLibraryFiles.storageId, downloadUploads.storageId),
            eq(musicLibraryFiles.objectKey, downloadUploads.objectKey),
            isNull(musicLibraryFiles.deletedAt),
          ),
        )
        // A connector song is listed once it is matched to a MusicBrainz album.
        .leftJoin(musicTracks, eq(musicTracks.mediaKey, downloads.resourceKey))
        .where(
          and(
            eq(downloadUploads.status, 'completed'),
            isNull(downloadUploads.deletedAt),
            or(
              and(eq(downloads.resourceKind, 'release'), like(downloads.resourceKey, 'musicbrainz:release%')),
              and(eq(downloads.resourceKind, 'music_track'), isNotNull(musicTracks.albumKey)),
            ),
            isNull(musicLibraryFiles.id),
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

/** Indexed tracks on enabled storages, newest album first, then in disc and track order. */
async function tracks(db: Db, filter: ReturnType<typeof eq> | undefined): Promise<MusicLibraryTrackRow[]> {
  const rows = await db
    .select({ file: musicLibraryFiles, album: musicLibraryAlbums })
    .from(musicLibraryFiles)
    .innerJoin(musicLibraryAlbums, eq(musicLibraryAlbums.id, musicLibraryFiles.albumId))
    .innerJoin(
      storages,
      and(eq(storages.id, musicLibraryFiles.storageId), eq(storages.isEnabled, true), isNull(storages.deletedAt)),
    )
    .where(and(isNull(musicLibraryFiles.deletedAt), filter))
    .orderBy(
      desc(musicLibraryAlbums.createdAt),
      asc(musicLibraryAlbums.id),
      asc(musicLibraryFiles.discNumber),
      asc(musicLibraryFiles.trackNumber),
      asc(musicLibraryFiles.fileName),
    )
  return rows.map(({ file, album }) => ({ ...toFile(file), album: toAlbum(album) }))
}

function toAlbum(row: MusicLibraryAlbumRow): MusicLibraryAlbumRecord {
  return {
    id: row.id,
    albumKey: row.albumKey,
    requestedKey: row.requestedKey,
    title: row.title,
    artist: row.artist,
    artistKey: row.artistKey,
    releaseYear: row.releaseYear,
    coverUrl: row.coverUrl,
    coverRetryAt: row.coverRetryAt,
    genres: parseList<string>(row.genresJson).filter((item) => typeof item === 'string'),
    tracks: parseList<AlbumTrack>(row.tracksJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function toFile(row: MusicLibraryFileRow): MusicLibraryFileRecord {
  return {
    id: row.id,
    albumId: row.albumId,
    discNumber: row.discNumber,
    trackNumber: row.trackNumber,
    title: row.title,
    recordingKey: row.recordingKey,
    durationMs: row.durationMs,
    format: row.format,
    bitDepth: row.bitDepth,
    sampleRateHz: row.sampleRateHz,
    storageId: row.storageId,
    objectKey: row.objectKey,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    downloadId: row.downloadId,
    createdAt: row.createdAt,
  }
}

function parseList<T>(json: string): T[] {
  try {
    const value = JSON.parse(json) as unknown
    return Array.isArray(value) ? (value as T[]) : []
  } catch {
    return []
  }
}
