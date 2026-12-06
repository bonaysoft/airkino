import { MetadataBusyError } from '@server/kernel/errors'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { MusicAlbumDetails } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  ARTWORK_BACKFILL_ALBUM_LIMIT,
  backfillMusicArtwork,
  getLibraryAlbum,
  listLibraryAlbums,
  listLibraryArtists,
  listLibraryTracks,
  openLibraryTrack,
} from './music-files'
import type { MusicLibraryAlbumRecord, MusicLibraryRepo, MusicLibraryTrackRow } from './ports'

afterEach(() => vi.restoreAllMocks())

const GROUP = 'b1392450-e666-3926-a536-22c65f834433'
const ALBUM_KEY = `musicbrainz:release-group:${GROUP}`
const RADIOHEAD = 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711'
const links = { trackStream: (id: string) => `/api/music-library/tracks/${id}/stream` }

function album(overrides: Partial<MusicAlbumDetails> = {}): MusicAlbumDetails {
  return {
    mediaKey: ALBUM_KEY,
    provider: 'musicbrainz',
    resourceType: 'release-group',
    mbid: GROUP,
    releaseGroupMbid: GROUP,
    title: 'OK Computer',
    artist: 'Radiohead',
    artists: [{ id: 'a74b1b7f-71a5-4011-9441-d0b5e4122711', name: 'Radiohead', joinPhrase: '' }],
    firstReleaseDate: '1997-05-21',
    releaseYear: '1997',
    releaseDate: '1997-05-21',
    country: null,
    primaryType: 'Album',
    secondaryTypes: [],
    disambiguation: null,
    coverArt: { frontUrl: null, frontThumbnailUrl: 'https://cover/250', backUrl: null, backThumbnailUrl: null },
    detailMediaKey: ALBUM_KEY,
    releaseMbid: null,
    preferredRelease: {
      mbid: GROUP,
      mediaKey: ALBUM_KEY,
      title: 'OK Computer',
      date: null,
      country: null,
      status: null,
      barcode: null,
      formats: [],
    },
    releases: [],
    barcode: null,
    aliases: [],
    formats: [],
    media: [
      {
        position: 1,
        format: 'CD',
        title: null,
        trackCount: 2,
        tracks: [
          { position: 1, number: '1', title: 'Airbag', lengthMs: 1000, recordingMediaKey: null, isrcs: [] },
          { position: 2, number: '2', title: 'Paranoid Android', lengthMs: 2000, recordingMediaKey: null, isrcs: [] },
        ],
      },
    ] as unknown as MusicAlbumDetails['media'],
    ...overrides,
  } as MusicAlbumDetails
}

function albumRecord(overrides: Partial<MusicLibraryAlbumRecord> = {}): MusicLibraryAlbumRecord {
  return {
    itemId: 'album-1',
    albumKey: ALBUM_KEY,
    title: 'OK Computer',
    artist: 'Radiohead',
    artistKey: RADIOHEAD,
    releaseYear: '1997',
    coverUrl: 'https://cover/250',
    genres: [],
    tracks: [
      { discNumber: 1, trackNumber: 1, title: 'Airbag', recordingKey: null, durationMs: 1000 },
      { discNumber: 1, trackNumber: 2, title: 'Paranoid Android', recordingKey: null, durationMs: 2000 },
    ],
    ...overrides,
  }
}

function trackRow(album: MusicLibraryAlbumRecord, overrides: Partial<MusicLibraryTrackRow>): MusicLibraryTrackRow {
  return {
    id: 'track-file',
    discNumber: 1,
    trackNumber: 1,
    title: 'Airbag',
    recordingKey: null,
    durationMs: 1000,
    format: 'flac',
    bitDepth: null,
    sampleRateHz: null,
    storageId: 'storage-1',
    key: 'a/01 Airbag.flac',
    objectKey: 'a/01 Airbag.flac',
    fileName: '01 Airbag.flac',
    sizeBytes: 10,
    createdAt: 1,
    album,
    ...overrides,
  }
}

/** The music library holding these track files, in the repository's order. */
function fakeDeps(rows: MusicLibraryTrackRow[] = []) {
  const repo: MusicLibraryRepo = {
    async findAlbum(key) {
      return rows.find((row) => row.album.albumKey === key)?.album ?? null
    },
    async getFile(id) {
      return rows.find((row) => row.id === id) ?? null
    },
    async listTracks(albumKey, recordingKey) {
      return rows.filter(
        (row) => (!albumKey || row.album.albumKey === albumKey) && (!recordingKey || row.recordingKey === recordingKey),
      )
    },
    listAlbumsDueForCover: async () => [],
    updateAlbumCover: async () => {},
    listSavedAlbumsDueForCover: async () => [],
    updateSavedAlbumCover: async () => {},
  }
  return { deps: { musicLibraryRepo: repo } as unknown as Deps }
}

describe('music library', () => {
  const okComputer = albumRecord()
  const demo = albumRecord({
    itemId: 'album-2',
    albumKey: 'musicbrainz:release-group:00000000-0000-4000-8000-000000000000',
    title: 'Demo',
    artist: 'Garage Band',
    artistKey: null,
    tracks: [{ discNumber: 1, trackNumber: 1, title: 'x', recordingKey: null, durationMs: 1000 }],
  })

  it('lists albums, artists and tracks, grouping artists MusicBrainz does not credit by name [spec: music/artwork-kept]', async () => {
    const { deps } = fakeDeps([
      trackRow(okComputer, { id: 'f2', trackNumber: 2, title: 'Paranoid Android', durationMs: 2000 }),
      trackRow(okComputer, { id: 'f1' }),
      trackRow(demo, { id: 'f3', title: 'x', format: 'mp3' }),
    ])
    const albums = await listLibraryAlbums(deps)
    expect(
      albums.map((item) => [item.title, item.trackCount, item.listedTrackCount, item.formats, item.durationMs]),
    ).toEqual([
      ['OK Computer', 2, 2, ['flac'], 3000],
      ['Demo', 1, 1, ['mp3'], 1000],
    ])
    expect(await listLibraryArtists(deps)).toEqual([
      { artistKey: null, name: 'Garage Band', albumCount: 1, trackCount: 1, coverUrl: 'https://cover/250' },
      { artistKey: RADIOHEAD, name: 'Radiohead', albumCount: 1, trackCount: 2, coverUrl: 'https://cover/250' },
    ])
    const tracks = await listLibraryTracks(deps, links)
    expect(tracks[0].streamUrl).toBe('/api/music-library/tracks/f2/stream')
    const details = await getLibraryAlbum(deps, ALBUM_KEY, links)
    expect(details?.tracks.map((track) => track.title)).toEqual(['Paranoid Android', 'Airbag'])
    expect(await getLibraryAlbum(deps, 'musicbrainz:release-group:none', links)).toBeNull()
  })

  it('groups two albums by one credited artist', async () => {
    const kidA = albumRecord({ itemId: 'album-3', albumKey: 'musicbrainz:release-group:kid-a', title: 'Kid A' })
    const { deps } = fakeDeps([trackRow(okComputer, { id: 'f1' }), trackRow(kidA, { id: 'f2' })])
    expect(await listLibraryArtists(deps)).toEqual([expect.objectContaining({ albumCount: 2, trackCount: 2 })])
  })

  it('refuses to open a track the library does not hold', async () => {
    const { deps } = fakeDeps()
    await expect(openLibraryTrack(deps, 'secret', { trackId: 'missing', method: 'GET' })).rejects.toThrow(
      'Track not found',
    )
  })
})

describe('held album cover refresh', () => {
  function fixture() {
    const { deps } = fakeDeps()
    const existing = { itemId: 'held', albumKey: ALBUM_KEY }
    const listAlbumsDueForCover = vi.fn(async () => [existing])
    const updateAlbumCover = vi.fn(async () => {})
    const read = vi.fn(async () => ({ ...album(), degraded: false }))
    const siteSettings = createMemorySiteSettings()
    const raise = vi.spyOn(siteSettings, 'raise')
    const acquire = vi.fn(async () => true)
    const release = vi.fn(async () => {})
    Object.assign(deps, {
      musicDetail: { album: read },
      metadataCloud: { baseUrl: () => 'mb', providers: async () => ['deezer'] },
      siteSettings,
      leases: { acquire, release },
    })
    Object.assign(deps.musicLibraryRepo, { listAlbumsDueForCover, updateAlbumCover })
    return { deps, read, acquire, release, listAlbumsDueForCover, updateAlbumCover, raise }
  }

  it('reads due albums under a lease and writes a complete cover to the album itself', async () => {
    const { deps, read, release, listAlbumsDueForCover, updateAlbumCover } = fixture()
    await backfillMusicArtwork(deps, 100)
    expect(listAlbumsDueForCover).toHaveBeenCalledWith(
      { retryBefore: 100 - 86_400_000, refreshBefore: 100 - 30 * 86_400_000 },
      ARTWORK_BACKFILL_ALBUM_LIMIT,
    )
    expect(read).toHaveBeenCalledWith(GROUP)
    expect(updateAlbumCover).toHaveBeenCalledWith('held', 'https://cover/250')
    expect(release).toHaveBeenCalledOnce()
  })

  it('refreshes covers on saved albums that have no archived files', async () => {
    const { deps, listAlbumsDueForCover, updateAlbumCover } = fixture()
    listAlbumsDueForCover.mockResolvedValueOnce([])
    const updateSavedAlbumCover = vi.fn()
    Object.assign(deps.musicLibraryRepo, {
      listSavedAlbumsDueForCover: async () => [{ id: 'saved', albumKey: ALBUM_KEY }],
      updateSavedAlbumCover,
    })
    await backfillMusicArtwork(deps, 100)
    expect(updateSavedAlbumCover).toHaveBeenCalledExactlyOnceWith('saved', 'https://cover/250', expect.any(Number))
    expect(updateAlbumCover).not.toHaveBeenCalled()
  })

  it('keeps the previous cover on degraded responses, missing editions and failures', async () => {
    const { deps, read, updateAlbumCover } = fixture()
    read.mockResolvedValueOnce({ ...album(), degraded: true })
    read.mockResolvedValueOnce({ ...album({ preferredRelease: null }), degraded: false })
    read.mockRejectedValueOnce(new Error('upstream unavailable'))
    for (let i = 0; i < 3; i++) await backfillMusicArtwork(deps, 100)
    // The read is recorded, so the album waits a day before it is tried again.
    expect(updateAlbumCover.mock.calls).toEqual(Array.from({ length: 3 }, () => ['held', null]))
  })

  it('stops when the lease is held or AirMeta asks for a cooldown', async () => {
    const { deps, read, listAlbumsDueForCover, updateAlbumCover, acquire, raise } = fixture()
    acquire.mockResolvedValueOnce(false)
    await backfillMusicArtwork(deps, 100)
    expect(listAlbumsDueForCover).not.toHaveBeenCalled()
    listAlbumsDueForCover.mockResolvedValueOnce([
      { itemId: 'held', albumKey: ALBUM_KEY },
      { itemId: 'later', albumKey: ALBUM_KEY },
    ])
    read.mockRejectedValueOnce(new MetadataBusyError(30))
    await backfillMusicArtwork(deps, 100)
    expect(raise).toHaveBeenCalledWith('metadata_busy_until', 30_100, 100)
    // A busy read leaves the album due, and the rest wait for the cooldown.
    expect(updateAlbumCover).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledOnce()
  })
})
