// The music index (R16, IA D5 and G7): albums the drive holds, filled as the files of an
// album request's download, or a connector song matched to MusicBrainz, are archived, and listed
// as Music → Library.

import type { ArchivedFile } from '@server/domain/media-file'
import {
  type AlbumTrack,
  audioFormat,
  isAudioFile,
  placeAudioFile,
  readAudioResolution,
} from '@server/domain/music-file'
import { buildMusicBrainzArtistKey, buildMusicBrainzMediaKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { LibraryAlbum, LibraryAlbumDetails, LibraryArtist, LibraryTrack, MusicAlbumDetails } from '@shared/types'
import type { Deps } from './deps'
import { type DownloadStream, openArchivedFile } from './download-streams'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { claimMetadataRead } from './metadata-read-lease'
import { readMusicAlbum } from './music-detail'
import type { MusicLibraryAlbumRecord, MusicLibraryTrackRow } from './ports'
import { MetadataBusyError, ResourceNotFoundError, ResourceUpstreamError } from './resource-errors'

/** How many unindexed album uploads one backfill run indexes. */
const BACKFILL_LIMIT = 30
/** How many held album covers one run refreshes. */
export const ARTWORK_BACKFILL_ALBUM_LIMIT = 6
const COVER_RETRY_MS = 24 * 60 * 60 * 1000
const COVER_REFRESH_MS = 30 * COVER_RETRY_MS

export interface MusicLibraryLinks {
  trackStream(trackId: string): string
}

/** Whether a download's media key is a MusicBrainz album or album edition. */
export function isAlbumKey(mediaKey: string): boolean {
  const key = parseMusicBrainzMediaKey(mediaKey)
  return key?.resourceType === 'release-group' || key?.resourceType === 'release'
}

/** The album and the folder an album download's files are archived under: `Music/Artist/Album (Year)`. */
export async function albumArchiveFolder(deps: Deps, mediaKey: string): Promise<string | null> {
  try {
    const album = await indexedAlbum(deps, mediaKey)
    const name = album.releaseYear ? `${album.title} (${album.releaseYear})` : album.title
    return ['Music', album.artist ?? 'Unknown Artist', name].join('/')
  } catch {
    return null
  }
}

/**
 * The MusicBrainz album a connector song's download is filed under, or null when the download is
 * not a connector song or the song is not matched to MusicBrainz.
 */
export async function musicTrackAlbumKey(
  deps: Deps,
  download: { resourceKind: string; resourceKey: string },
): Promise<string | null> {
  if (download.resourceKind !== 'music_track') return null
  const track = await deps.musicCollectionsRepo.getTrackByMediaKey(download.resourceKey)
  return track?.musicbrainz.status === 'matched' ? track.musicbrainz.albumKey : null
}

/**
 * Adds an archived audio file to the music index, placed on its album's track list: an album
 * download's file by its name, and a connector song's file on the MusicBrainz recording it was
 * matched to. Returns false for a file the index does not hold (not audio, or neither an album
 * nor a matched song); indexing a file that is already indexed changes nothing.
 */
export async function indexArchivedMusicFile(deps: Deps, file: ArchivedFile, now = Date.now()): Promise<boolean> {
  if (!isAudioFile(file.fileName, file.contentType)) return false
  const target = await musicFileTarget(deps, file.mediaKey)
  if (!target) return false
  const album = await indexedAlbum(deps, target.albumKey, now)
  const listed = target.recordingKey ? album.tracks.find((track) => track.recordingKey === target.recordingKey) : null
  const placement = listed
    ? {
        discNumber: listed.discNumber,
        trackNumber: listed.trackNumber,
        title: listed.title,
        recordingKey: listed.recordingKey,
        durationMs: listed.durationMs,
        format: audioFormat(file.fileName),
      }
    : placeAudioFile(file.objectKey, album.tracks)
  await deps.musicLibraryRepo.createFile({
    id: crypto.randomUUID(),
    albumId: album.id,
    ...placement,
    ...readAudioResolution(placement.format, file.releaseTitle, file.objectKey),
    storageId: file.storageId,
    objectKey: file.objectKey,
    fileName: file.fileName,
    sizeBytes: file.sizeBytes,
    downloadId: file.downloadId,
    createdAt: now,
  })
  return true
}

/** The album a download's file goes on, and for a connector song the recording it is. */
async function musicFileTarget(
  deps: Deps,
  mediaKey: string,
): Promise<{ albumKey: string; recordingKey: string | null } | null> {
  if (isAlbumKey(mediaKey)) return { albumKey: mediaKey, recordingKey: null }
  const track = await deps.musicCollectionsRepo.getTrackByMediaKey(mediaKey)
  if (track?.musicbrainz.status !== 'matched' || !track.musicbrainz.albumKey) return null
  return { albumKey: track.musicbrainz.albumKey, recordingKey: track.musicbrainz.recordingKey }
}

/** Indexes album uploads that have no music index entry yet, then backfills missing library artwork. */
export async function backfillMusicFiles(deps: Deps, now = Date.now()): Promise<{ indexed: number; failed: number }> {
  if (await isMetadataCoolingDown(deps, now)) return { indexed: 0, failed: 0 }
  let indexed = 0
  let failed = 0
  for (const file of await deps.musicLibraryRepo.listUnindexedArchivedFiles(BACKFILL_LIMIT)) {
    try {
      if (await indexArchivedMusicFile(deps, file, now)) indexed += 1
    } catch (error) {
      if (error instanceof MetadataBusyError) {
        if (deps.instanceSettingsRepo) await noteMetadataBusy(deps, error, now)
        break
      }
      failed += 1
      console.warn(
        JSON.stringify({
          event: 'music_file.backfill.failed',
          downloadId: file.downloadId,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
  }
  await backfillMusicArtwork(deps, now)
  return { indexed, failed }
}

export async function backfillMusicArtwork(deps: Deps, now = Date.now()): Promise<void> {
  const repo = deps.musicLibraryRepo
  if (
    !deps.musicDetail ||
    !repo.updateAlbumCover ||
    !repo.listAlbumsDueForCover ||
    (await isMetadataCoolingDown(deps, now))
  )
    return
  const release = await claimMetadataRead(deps.dispatchLanesRepo, 'music-library-artwork-backfill')
  if (!release) return
  try {
    const [archived, saved] = await Promise.all([
      repo.listAlbumsDueForCover(now, ARTWORK_BACKFILL_ALBUM_LIMIT),
      repo.listSavedAlbumsDueForCover?.(now, ARTWORK_BACKFILL_ALBUM_LIMIT) ?? [],
    ])
    const due = archived.flatMap((album, index) => [
      { ...album, update: repo.updateAlbumCover },
      ...(saved[index] ? [{ ...saved[index], update: repo.updateSavedAlbumCover }] : []),
    ])
    due.push(...saved.slice(archived.length).map((album) => ({ ...album, update: repo.updateSavedAlbumCover })))
    for (const album of due.slice(0, ARTWORK_BACKFILL_ALBUM_LIMIT)) {
      if (await isMetadataCoolingDown(deps, now)) break
      let cover: string | null | undefined
      try {
        cover = completeAlbumCover(await readMusicAlbum(deps, album.albumKey))
      } catch (error) {
        if (error instanceof MetadataBusyError) {
          if (deps.instanceSettingsRepo) await noteMetadataBusy(deps, error, now)
          await album.update?.(album.id, undefined, now + error.retryAfterSeconds * 1000)
          break
        }
      }
      await album.update?.(album.id, cover, albumCoverRetryAt(cover, now))
    }
  } finally {
    await release()
  }
}

export function albumCoverRetryAt(coverUrl: string | null | undefined, now: number): number {
  return now + (coverUrl ? COVER_REFRESH_MS : COVER_RETRY_MS)
}

export function completeAlbumCover(album: MusicAlbumDetails & { degraded: boolean }): string | null | undefined {
  if (album.degraded || !album.preferredRelease) return undefined
  return album.coverArt.frontUrl ?? album.coverArt.frontThumbnailUrl
}

async function isMetadataCoolingDown(deps: Deps, now: number): Promise<boolean> {
  return deps.instanceSettingsRepo ? (await metadataCooldownUntil(deps, now)) !== null : false
}

/**
 * The indexed album a media key names. An album already indexed is read from the index, so
 * the files of one download do not each ask MusicBrainz again.
 */
async function indexedAlbum(deps: Deps, mediaKey: string, now = Date.now()): Promise<MusicLibraryAlbumRecord> {
  const key = parseMusicBrainzMediaKey(mediaKey)
  const known = await deps.musicLibraryRepo.findAlbum(mediaKey)
  if (known && known.tracks.length > 0) return known
  const details = await readMusicAlbum(deps, mediaKey)
  if (details.degraded || !details.preferredRelease) {
    if (known) return known
    throw new ResourceUpstreamError('Complete album details are unavailable.')
  }
  const coverUrl = completeAlbumCover(details) ?? null
  return deps.musicLibraryRepo.upsertAlbum(
    {
      ...albumRecord(details),
      coverUrl,
      coverRetryAt: albumCoverRetryAt(coverUrl, now),
      requestedKey: key?.resourceType === 'release-group' && details.mediaKey !== mediaKey ? mediaKey : null,
    },
    now,
  )
}

function albumRecord(details: MusicAlbumDetails): Omit<MusicLibraryAlbumRecord, 'id' | 'createdAt' | 'updatedAt'> {
  const artistId = details.artists.find((artist) => artist.id)?.id ?? null
  return {
    albumKey: buildMusicBrainzMediaKey('release-group', details.releaseGroupMbid),
    title: details.title,
    artist: details.artist,
    artistKey: artistId ? buildMusicBrainzArtistKey(artistId) : null,
    releaseYear: details.releaseYear,
    coverUrl: details.coverArt.frontUrl ?? details.coverArt.frontThumbnailUrl,
    genres: details.genres ?? [],
    tracks: details.media.flatMap((medium) =>
      medium.tracks.map(
        (track): AlbumTrack => ({
          discNumber: medium.position,
          trackNumber: track.position,
          title: track.title,
          recordingKey: track.recordingMediaKey ?? null,
          durationMs: track.lengthMs,
        }),
      ),
    ),
  }
}

// ─── Listing ────────────────────────────────────────────────────────────────

/** Every album the drive holds, newest addition first. */
export async function listLibraryAlbums(deps: Deps): Promise<LibraryAlbum[]> {
  return groupAlbums(await deps.musicLibraryRepo.listTracks())
}

export async function listLibraryArtists(deps: Deps): Promise<LibraryArtist[]> {
  const artists = new Map<string, LibraryArtist>()
  for (const album of groupAlbums(await deps.musicLibraryRepo.listTracks())) {
    const id = album.artistKey ?? `name:${album.artist ?? ''}`
    const current = artists.get(id)
    if (current) {
      current.albumCount += 1
      current.trackCount += album.trackCount
      continue
    }
    artists.set(id, {
      artistKey: album.artistKey,
      name: album.artist ?? '',
      albumCount: 1,
      trackCount: album.trackCount,
      coverUrl: album.coverUrl,
    })
  }
  return [...artists.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** The albums the drive holds by an artist, with their held tracks, from one read of the drive. */
export async function listArtistLibrary(
  deps: Deps,
  links: MusicLibraryLinks,
  artistKey: string,
): Promise<{ albums: LibraryAlbum[]; tracks: LibraryTrack[] }> {
  const rows = await deps.musicLibraryRepo.listTracks()
  const albums = groupAlbums(rows)
  const mine = rows.filter((row) => row.album.artistKey === artistKey)
  return { albums, tracks: mine.map((row) => toTrack(row, links)) }
}

/** Every track the drive holds, newest album first and in track order. */
export async function listLibraryTracks(
  deps: Deps,
  links: MusicLibraryLinks,
  recordingKey?: string,
): Promise<LibraryTrack[]> {
  const rows = await deps.musicLibraryRepo.listTracks(undefined, recordingKey)
  return rows.map((row) => toTrack(row, links))
}

/** An album the drive holds, with its tracks in order; null when the drive holds none of it. */
export async function getLibraryAlbum(
  deps: Deps,
  albumKey: string,
  links: MusicLibraryLinks,
): Promise<LibraryAlbumDetails | null> {
  const rows = await deps.musicLibraryRepo.listTracks(albumKey)
  const [grouped] = groupAlbums(rows)
  if (!grouped) return null
  return { album: grouped, tracks: rows.map((row) => toTrack(row, links)) }
}

/** Opens an indexed track for the browser's audio player. */
export async function openLibraryTrack(
  deps: Deps,
  credentialsSecret: string,
  input: { trackId: string; range?: string; method: 'GET' | 'HEAD' },
): Promise<DownloadStream> {
  const track = await deps.musicLibraryRepo.getFile(input.trackId)
  if (!track) throw new ResourceNotFoundError('Track not found.')
  return openArchivedFile(deps, credentialsSecret, {
    storageId: track.storageId,
    objectKey: track.objectKey,
    range: input.range,
    method: input.method,
  })
}

function groupAlbums(rows: MusicLibraryTrackRow[]): LibraryAlbum[] {
  const albums = new Map<string, { album: MusicLibraryAlbumRecord; rows: MusicLibraryTrackRow[] }>()
  for (const row of rows) {
    const entry = albums.get(row.album.id)
    if (entry) entry.rows.push(row)
    else albums.set(row.album.id, { album: row.album, rows: [row] })
  }
  return [...albums.values()].map(({ album, rows: files }) => ({
    mediaKey: album.albumKey,
    title: album.title,
    artist: album.artist,
    artistKey: album.artistKey,
    releaseYear: album.releaseYear,
    coverUrl: album.coverUrl,
    genres: album.genres,
    trackCount: files.length,
    listedTrackCount: album.tracks.length,
    durationMs: files.reduce((total, file) => total + (file.durationMs ?? 0), 0),
    formats: [...new Set(files.map((file) => file.format))],
    addedAt: new Date(Math.max(...files.map((file) => file.createdAt))).toISOString(),
  }))
}

function toTrack(row: MusicLibraryTrackRow, links: MusicLibraryLinks): LibraryTrack {
  return {
    id: row.id,
    albumKey: row.album.albumKey,
    albumTitle: row.album.title,
    artist: row.album.artist,
    artistKey: row.album.artistKey,
    coverUrl: row.album.coverUrl,
    discNumber: row.discNumber,
    trackNumber: row.trackNumber,
    title: row.title,
    recordingKey: row.recordingKey,
    durationMs: row.durationMs,
    format: row.format,
    bitDepth: row.bitDepth,
    sampleRateHz: row.sampleRateHz,
    sizeBytes: row.sizeBytes,
    addedAt: new Date(row.createdAt).toISOString(),
    streamUrl: links.trackStream(row.id),
  }
}
