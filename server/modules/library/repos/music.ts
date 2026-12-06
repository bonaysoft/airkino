// The library's music, read from the catalog: a track file is on its Audio item, under its album
// (MusicAlbum) under the album's artist (MusicArtist). An album's Audio items are every track its
// release lists, held or not.
import { jfMediaFiles, jfMediaItems, musicCollections, storages } from '@server/db/schema'
import type { AlbumTrack } from '@server/domain/music-file'
import { buildMusicBrainzArtistKey, buildMusicBrainzMediaKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import { MediaCatalog } from '@tftt/airfin-core'
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, lte, or, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { PROVIDERS } from '../domain/item-keys'
import type { FileMediaInfo, MusicLibraryAlbumRecord, MusicLibraryRepo, MusicLibraryTrackRow } from '../ports'
import { chunks, type Db, externalIdOf, itemsByExternalIds, liveItem } from './jf'

const albumItem = alias(jfMediaItems, 'album_item')
const artistItem = alias(jfMediaItems, 'artist_item')

const TICKS_PER_MS = 10_000

/** The album item a release-group or release key names. */
async function albumItemOf(db: Db, albumKey: string): Promise<string | null> {
  const key = parseMusicBrainzMediaKey(albumKey)
  if (!key || key.resourceType === 'recording') return null
  const provider = key.resourceType === 'release-group' ? PROVIDERS.musicbrainzReleaseGroup : 'musicbrainz-release'
  return (await itemsByExternalIds(db, provider, [key.mbid])).get(key.mbid) ?? null
}

/** The albums of these items, with their listed tracks. */
async function albums(db: Db, ids: readonly string[]): Promise<Map<string, MusicLibraryAlbumRecord>> {
  const out = new Map<string, MusicLibraryAlbumRecord>()
  for (const chunk of chunks([...new Set(ids)])) {
    const rows = await db
      .select({
        album: jfMediaItems,
        releaseGroup: externalIdOf(jfMediaItems.id, PROVIDERS.musicbrainzReleaseGroup),
        artist: artistItem.title,
        artistMbid: externalIdOf(artistItem.id, PROVIDERS.musicbrainzArtist),
      })
      .from(jfMediaItems)
      .leftJoin(artistItem, eq(artistItem.id, jfMediaItems.parentId))
      .where(inArray(jfMediaItems.id, chunk))
    const tracks = await db
      .select({
        parentId: jfMediaItems.parentId,
        discNumber: jfMediaItems.parentIndexNumber,
        trackNumber: jfMediaItems.indexNumber,
        title: jfMediaItems.title,
        runtimeTicks: jfMediaItems.runtimeTicks,
        recording: externalIdOf(jfMediaItems.id, PROVIDERS.musicbrainzRecording),
      })
      .from(jfMediaItems)
      .where(and(inArray(jfMediaItems.parentId, chunk), eq(jfMediaItems.type, 'Audio'), liveItem))
      .orderBy(asc(jfMediaItems.parentIndexNumber), asc(jfMediaItems.indexNumber))
    for (const { album, releaseGroup, artist, artistMbid } of rows) {
      if (!releaseGroup) continue
      const details = album.details ?? {}
      out.set(album.id, {
        itemId: album.id,
        albumKey: buildMusicBrainzMediaKey('release-group', releaseGroup),
        title: album.title,
        artist: artist ?? details.creators?.[0] ?? null,
        artistKey: artistMbid ? buildMusicBrainzArtistKey(artistMbid) : null,
        releaseYear: album.year === null ? null : String(album.year),
        coverUrl: details.posterPath ?? null,
        genres: details.genres ?? [],
        tracks: tracks
          .filter((track) => track.parentId === album.id && track.trackNumber !== null)
          .map(
            (track): AlbumTrack => ({
              discNumber: track.discNumber ?? 1,
              trackNumber: track.trackNumber ?? 0,
              title: track.title,
              recordingKey: track.recording ? buildMusicBrainzMediaKey('recording', track.recording) : null,
              durationMs: track.runtimeTicks === null ? null : Math.round(track.runtimeTicks / TICKS_PER_MS),
            }),
          ),
      })
    }
  }
  return out
}

/** Track files on enabled storages, newest album first, then in disc and track order. */
async function trackFiles(db: Db, filter: SQL | undefined): Promise<MusicLibraryTrackRow[]> {
  const rows = await db
    .select({
      file: jfMediaFiles,
      albumId: albumItem.id,
      discNumber: jfMediaItems.parentIndexNumber,
      trackNumber: jfMediaItems.indexNumber,
      title: jfMediaItems.title,
      runtimeTicks: jfMediaItems.runtimeTicks,
      recording: externalIdOf(jfMediaItems.id, PROVIDERS.musicbrainzRecording),
    })
    .from(jfMediaFiles)
    .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfMediaFiles.itemId))
    .innerJoin(albumItem, eq(albumItem.id, jfMediaItems.parentId))
    .innerJoin(
      storages,
      and(eq(storages.id, jfMediaFiles.storageId), eq(storages.isEnabled, true), isNull(storages.deletedAt)),
    )
    .where(
      and(
        isNull(jfMediaFiles.deletedAt),
        liveItem,
        eq(jfMediaItems.type, 'Audio'),
        isNull(albumItem.deletedAt),
        filter,
      ),
    )
    .orderBy(
      desc(albumItem.addedAt),
      asc(albumItem.id),
      asc(jfMediaItems.parentIndexNumber),
      asc(jfMediaItems.indexNumber),
      asc(jfMediaFiles.fileName),
    )
  const byId = await albums(
    db,
    rows.map((row) => row.albumId),
  )
  return rows.flatMap((row) => {
    const album = byId.get(row.albumId)
    if (!album) return []
    const info = (row.file.mediaInfo as FileMediaInfo | null) ?? {}
    return [
      {
        id: row.file.id,
        discNumber: row.discNumber ?? 1,
        trackNumber: row.trackNumber,
        title: row.title,
        recordingKey: row.recording ? buildMusicBrainzMediaKey('recording', row.recording) : null,
        durationMs: row.runtimeTicks === null ? null : Math.round(row.runtimeTicks / TICKS_PER_MS),
        format: row.file.container,
        bitDepth: info.bitDepth ?? null,
        sampleRateHz: info.sampleRate ?? null,
        storageId: row.file.storageId,
        key: row.file.remoteId,
        objectKey: row.file.remotePath,
        fileName: row.file.fileName,
        sizeBytes: row.file.size,
        createdAt: row.file.createdAt,
        album,
      },
    ]
  })
}

export function createMusicLibraryRepo(db: Db): MusicLibraryRepo {
  return {
    async findAlbum(albumKey) {
      const id = await albumItemOf(db, albumKey)
      return id ? ((await albums(db, [id])).get(id) ?? null) : null
    },

    async getFile(id) {
      const [row] = await trackFiles(db, eq(jfMediaFiles.id, id))
      return row ?? null
    },

    async listTracks(albumKey, recordingKey) {
      let filter: SQL | undefined
      if (albumKey) {
        const id = await albumItemOf(db, albumKey)
        if (!id) return []
        filter = eq(albumItem.id, id)
      }
      if (recordingKey) {
        const mbid = parseMusicBrainzMediaKey(recordingKey)?.mbid
        if (!mbid) return []
        filter = and(filter, eq(externalIdOf(jfMediaItems.id, PROVIDERS.musicbrainzRecording), mbid))
      }
      return trackFiles(db, filter)
    },

    async listAlbumsDueForCover({ retryBefore, refreshBefore }, limit) {
      const rows = await db
        .select({
          itemId: jfMediaItems.id,
          releaseGroup: externalIdOf(jfMediaItems.id, PROVIDERS.musicbrainzReleaseGroup),
        })
        .from(jfMediaItems)
        .where(
          and(
            eq(jfMediaItems.type, 'MusicAlbum'),
            liveItem,
            isNotNull(jfMediaItems.addedAt),
            or(
              isNull(jfMediaItems.refreshedAt),
              lt(jfMediaItems.refreshedAt, refreshBefore),
              and(
                lt(jfMediaItems.refreshedAt, retryBefore),
                sql`json_extract(${jfMediaItems.details}, '$.posterPath') is null`,
              ),
            ),
          ),
        )
        .orderBy(asc(jfMediaItems.refreshedAt), asc(jfMediaItems.id))
        .limit(limit)
      return rows.flatMap((row) =>
        row.releaseGroup
          ? [{ itemId: row.itemId, albumKey: buildMusicBrainzMediaKey('release-group', row.releaseGroup) }]
          : [],
      )
    },

    async updateAlbumCover(itemId, coverUrl) {
      await new MediaCatalog(db).refreshItem(itemId, coverUrl ? { details: { posterPath: coverUrl } } : {})
    },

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
  }
}
