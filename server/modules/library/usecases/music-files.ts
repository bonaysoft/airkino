// The music library (R16, IA D5 and G7): albums the library holds, filed by the music kind as an
// album request's download, or a connector song matched to MusicBrainz, is archived, and listed as
// Music → Library. Each held or saved album's cover is read again on a schedule, by the shelf.

import { ResourceNotFoundError } from '@server/kernel/errors'
import { type ArchivedFileStream, openArchivedFile } from '@server/modules/storage'
import type { LibraryAlbum, LibraryAlbumDetails, LibraryArtist, LibraryTrack } from '@shared/types/library'
import type { MusicLibraryAlbumRecord, MusicLibraryTrackRow } from '../ports'
import type { LibraryDeps } from './deps'

export interface MusicLibraryLinks {
  trackStream(trackId: string): string
}

// ─── Listing ────────────────────────────────────────────────────────────────

/** Every album the drive holds, newest addition first. */
export async function listLibraryAlbums(deps: LibraryDeps): Promise<LibraryAlbum[]> {
  return groupAlbums(await deps.musicLibraryRepo.listTracks())
}

export async function listLibraryArtists(deps: LibraryDeps): Promise<LibraryArtist[]> {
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
  deps: LibraryDeps,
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
  deps: LibraryDeps,
  links: MusicLibraryLinks,
  recordingKey?: string,
): Promise<LibraryTrack[]> {
  const rows = await deps.musicLibraryRepo.listTracks(undefined, recordingKey)
  return rows.map((row) => toTrack(row, links))
}

/** An album the drive holds, with its tracks in order; null when the drive holds none of it. */
export async function getLibraryAlbum(
  deps: LibraryDeps,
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
  deps: LibraryDeps,
  credentialsSecret: string,
  input: { trackId: string; range?: string; method: 'GET' | 'HEAD' },
): Promise<ArchivedFileStream> {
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
    const entry = albums.get(row.album.itemId)
    if (entry) entry.rows.push(row)
    else albums.set(row.album.itemId, { album: row.album, rows: [row] })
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
