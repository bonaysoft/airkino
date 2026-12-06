// The music library (R16, IA D5 and G7): albums the library holds, filed by the music kind as an
// album request's download, or a connector song matched to MusicBrainz, is archived, and listed as
// Music → Library. Each held album's cover is read again on a schedule.

import { MetadataBusyError, ResourceNotFoundError } from '@server/kernel/errors'
import { metadataCooldownUntil, noteMetadataBusy } from '@server/modules/metadata'
import type { LibraryAlbum, LibraryAlbumDetails, LibraryArtist, LibraryTrack, MusicAlbumDetails } from '@shared/types'
import type { Deps } from './deps'
import { type DownloadStream, openArchivedFile } from './download-streams'
import { claimMetadataRead } from './metadata-read-lease'
import { readMusicAlbum } from './music-detail'
import type { MusicLibraryAlbumRecord, MusicLibraryTrackRow } from './ports'

/** How many album covers one run reads. */
export const ARTWORK_BACKFILL_ALBUM_LIMIT = 6
const COVER_RETRY_MS = 24 * 60 * 60 * 1000
const COVER_REFRESH_MS = 30 * COVER_RETRY_MS

export interface MusicLibraryLinks {
  trackStream(trackId: string): string
}

/**
 * Reads again the covers of held albums, and of albums members saved, whose cover is missing or
 * old: a held album's when its card was last read, a saved album's at its retry time.
 */
export async function backfillMusicArtwork(deps: Deps, now = Date.now()): Promise<void> {
  const repo = deps.musicLibraryRepo
  if (!deps.musicDetail || (await isMetadataCoolingDown(deps, now))) return
  const release = await claimMetadataRead(deps.leases, 'music-library-artwork-backfill')
  if (!release) return
  try {
    const [held, saved] = await Promise.all([
      repo.listAlbumsDueForCover(
        { retryBefore: now - COVER_RETRY_MS, refreshBefore: now - COVER_REFRESH_MS },
        ARTWORK_BACKFILL_ALBUM_LIMIT,
      ),
      repo.listSavedAlbumsDueForCover(now, ARTWORK_BACKFILL_ALBUM_LIMIT),
    ])
    type Due = {
      albumKey: string
      /** Records a read; `busy` when AirMeta asked to wait, with when to try again. */
      update(cover: string | null | undefined, retryAt: number, busy: boolean): Promise<void>
    }
    const toHeld = (album: (typeof held)[number]): Due => ({
      albumKey: album.albumKey,
      // A held album is due by when its card was last read, so a busy read leaves it due.
      update: (cover, _retryAt, busy) =>
        busy ? Promise.resolve() : repo.updateAlbumCover(album.itemId, cover ?? null),
    })
    const toSaved = (album: (typeof saved)[number]): Due => ({
      albumKey: album.albumKey,
      update: (cover, retryAt) => repo.updateSavedAlbumCover(album.id, cover, retryAt),
    })
    const due = held.flatMap((album, index) => [toHeld(album), ...(saved[index] ? [toSaved(saved[index])] : [])])
    due.push(...saved.slice(held.length).map(toSaved))
    for (const album of due.slice(0, ARTWORK_BACKFILL_ALBUM_LIMIT)) {
      if (await isMetadataCoolingDown(deps, now)) break
      let cover: string | null | undefined
      try {
        cover = completeAlbumCover(await readMusicAlbum(deps, album.albumKey))
      } catch (error) {
        if (error instanceof MetadataBusyError) {
          await noteMetadataBusy(deps, error, now)
          await album.update(undefined, now + error.retryAfterSeconds * 1000, true)
          break
        }
      }
      await album.update(cover, albumCoverRetryAt(cover, now), false)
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
  return (await metadataCooldownUntil(deps, now)) !== null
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
