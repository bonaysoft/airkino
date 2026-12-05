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
import {
  buildMusicBrainzArtistKey,
  buildMusicBrainzMediaKey,
  parseMusicBrainzArtistKey,
  parseMusicBrainzMediaKey,
} from '@shared/media-key'
import type { LibraryAlbum, LibraryAlbumDetails, LibraryArtist, LibraryTrack, MusicAlbumDetails } from '@shared/types'
import type { Deps } from './deps'
import { type DownloadStream, openArchivedFile } from './download-streams'
import { resolveMusicTargets } from './media-sources'
import { findAlbumArtwork, findArtistPhotos } from './music-artwork'
import type { MusicLibraryAlbumRecord, MusicLibraryTrackRow } from './ports'
import { ResourceNotFoundError } from './resource-errors'

/** How many unindexed album uploads one backfill run indexes. */
const BACKFILL_LIMIT = 30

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

/** Indexes album uploads that have no music index entry yet, such as those MusicBrainz failed for. */
export async function backfillMusicFiles(deps: Deps): Promise<{ indexed: number; failed: number }> {
  let indexed = 0
  let failed = 0
  for (const file of await deps.musicLibraryRepo.listUnindexedArchivedFiles(BACKFILL_LIMIT)) {
    try {
      if (await indexArchivedMusicFile(deps, file)) indexed += 1
    } catch (error) {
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
  return { indexed, failed }
}

/**
 * The indexed album a media key names. An album already indexed is read from the index, so
 * the files of one download do not each ask MusicBrainz again.
 */
async function indexedAlbum(deps: Deps, mediaKey: string, now = Date.now()): Promise<MusicLibraryAlbumRecord> {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key?.resourceType === 'release-group') {
    const known = await deps.musicLibraryRepo.findAlbum(mediaKey)
    if (known && known.tracks.length > 0) return known
  }
  const details = await deps.musicProvider.details(await resolveMusicTargets(deps), mediaKey)
  return deps.musicLibraryRepo.upsertAlbum(albumRecord(details), now)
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

/** Every album the drive holds, newest addition first, with Deezer's cover when it has one. */
export async function listLibraryAlbums(deps: Deps): Promise<LibraryAlbum[]> {
  return withAlbumCovers(deps, groupAlbums(await deps.musicLibraryRepo.listTracks()))
}

async function withAlbumCovers(deps: Deps, albums: LibraryAlbum[]): Promise<LibraryAlbum[]> {
  const covers = await libraryCovers(deps, albums)
  return albums.map((album) => ({ ...album, coverUrl: covers.get(album.mediaKey) ?? album.coverUrl }))
}

/** Deezer's card-size cover of each album, by album key. */
async function libraryCovers(
  deps: Deps,
  albums: Pick<LibraryAlbum, 'mediaKey' | 'title' | 'artist'>[],
): Promise<Map<string, string>> {
  const artwork = await findAlbumArtwork(
    deps,
    albums.map((album) => ({ key: album.mediaKey, title: album.title, artist: album.artist })),
  )
  return new Map([...artwork].map(([key, art]) => [key, art.thumbnailUrl]))
}

/**
 * Every artist with albums in the drive, by name, with their Deezer photo or else their newest
 * album's cover. Only that album's cover is asked for, in the same round as the photos.
 */
export async function listLibraryArtists(deps: Deps): Promise<LibraryArtist[]> {
  const artists = new Map<string, LibraryArtist & { album: LibraryAlbum }>()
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
      album,
    })
  }
  const listed = [...artists.values()].sort((a, b) => a.name.localeCompare(b.name))
  const [photos, covers] = await Promise.all([
    findArtistPhotos(
      deps,
      listed.flatMap((artist) =>
        artist.artistKey && artist.name
          ? [{ key: artist.artistKey, name: artist.name, mbid: parseMusicBrainzArtistKey(artist.artistKey) }]
          : [],
      ),
    ),
    libraryCovers(
      deps,
      listed.map((artist) => artist.album),
    ),
  ])
  return listed.map(({ album, ...artist }) => {
    const photo = artist.artistKey ? photos.get(artist.artistKey) : undefined
    return { ...artist, coverUrl: photo?.thumbnailUrl ?? covers.get(album.mediaKey) ?? artist.coverUrl }
  })
}

/** Every track the drive holds, newest album first and in track order. */
export async function listLibraryTracks(deps: Deps, links: MusicLibraryLinks): Promise<LibraryTrack[]> {
  const rows = await deps.musicLibraryRepo.listTracks()
  const covers = await libraryCovers(deps, groupAlbums(rows))
  return rows.map((row) => toTrack(row, links, covers))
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
  const covers = await libraryCovers(deps, [grouped])
  const album = { ...grouped, coverUrl: covers.get(grouped.mediaKey) ?? grouped.coverUrl }
  return { album, tracks: rows.map((row) => toTrack(row, links, covers)) }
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
    durationMs: files.reduce((total, file) => total + (file.durationMs ?? 0), 0),
    formats: [...new Set(files.map((file) => file.format))],
    addedAt: new Date(Math.max(...files.map((file) => file.createdAt))).toISOString(),
  }))
}

function toTrack(row: MusicLibraryTrackRow, links: MusicLibraryLinks, covers: Map<string, string>): LibraryTrack {
  return {
    id: row.id,
    albumKey: row.album.albumKey,
    albumTitle: row.album.title,
    artist: row.album.artist,
    artistKey: row.album.artistKey,
    coverUrl: covers.get(row.album.albumKey) ?? row.album.coverUrl,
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
