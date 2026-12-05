import type { ArchivedFile } from '@server/domain/media-file'
import type { MusicAlbumDetails, MusicBrainzMatch } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  ARTWORK_BACKFILL_ALBUM_LIMIT,
  albumArchiveFolder,
  backfillMusicArtwork,
  backfillMusicFiles,
  getLibraryAlbum,
  indexArchivedMusicFile,
  listLibraryAlbums,
  listLibraryArtists,
  listLibraryTracks,
  musicTrackAlbumKey,
  openLibraryTrack,
} from './music-files'
import type {
  InstanceSettingsRepo,
  MusicLibraryAlbumRecord,
  MusicLibraryFileRecord,
  MusicLibraryRepo,
  MusicLibraryTrackRow,
} from './ports'
import { MetadataBusyError } from './resource-errors'

afterEach(() => vi.restoreAllMocks())

const GROUP = 'b1392450-e666-3926-a536-22c65f834433'
const ALBUM_KEY = `musicbrainz:release-group:${GROUP}`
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

function archived(overrides: Partial<ArchivedFile> = {}): ArchivedFile {
  return {
    downloadId: 'download-1',
    mediaKey: ALBUM_KEY,
    releaseTitle: 'Radiohead - OK Computer',
    infoHash: null,
    storageId: 'storage-1',
    objectKey: 'Music/Radiohead/OK Computer (1997)/02 Paranoid Android.flac',
    fileName: '02 Paranoid Android.flac',
    contentType: 'audio/flac',
    sizeBytes: 10,
    fileIdx: 1,
    ...overrides,
  }
}

function fakeDeps(details: (key: string) => Promise<MusicAlbumDetails> = async () => album()) {
  const albums: MusicLibraryAlbumRecord[] = []
  const files: MusicLibraryFileRecord[] = []
  const unindexed: ArchivedFile[] = []
  const rows = (): MusicLibraryTrackRow[] =>
    files.map((file) => ({
      ...file,
      album: albums.find((item) => item.id === file.albumId) as MusicLibraryAlbumRecord,
    }))
  const repo: MusicLibraryRepo = {
    async upsertAlbum(input, now) {
      const existing = albums.find((item) => item.albumKey === input.albumKey)
      if (existing) {
        Object.assign(existing, input, { updatedAt: now })
        return existing
      }
      const record = { ...input, id: `album-${albums.length + 1}`, createdAt: now, updatedAt: now }
      albums.push(record)
      return record
    },
    async findAlbum(key) {
      return albums.find((item) => item.albumKey === key || item.requestedKey === key) ?? null
    },
    async createFile(record) {
      if (files.some((file) => file.objectKey === record.objectKey)) return false
      files.push(record)
      return true
    },
    async getFile(id) {
      return rows().find((row) => row.id === id) ?? null
    },
    async listTracks(albumKey) {
      return rows().filter((row) => !albumKey || row.album.albumKey === albumKey)
    },
    async listUnindexedArchivedFiles() {
      return unindexed
    },
  }
  const detailsSpy = vi.fn(details)
  const songs = new Map<string, MusicBrainzMatch>()
  const deps = {
    musicLibraryRepo: repo,
    musicCollectionsRepo: {
      async getTrackByMediaKey(mediaKey: string) {
        const musicbrainz = songs.get(mediaKey)
        return musicbrainz ? { mediaKey, musicbrainz } : null
      },
    },
    musicProvider: { details: (_targets: unknown, key: string) => detailsSpy(key) },
    mediaSourcesRepo: {
      async list() {
        return []
      },
      async getEnabledByKind() {
        return null
      },
    },
    metadataSettingsRepo: {
      async get() {
        return null
      },
    },
  } as unknown as Deps
  return { deps, albums, files, unindexed, detailsSpy, songs }
}

vi.mock('./media-sources', () => ({
  resolveManagedMusicSource: async () => ({ baseUrl: 'mb', language: 'en' }),
  resolveMusicTargets: async () => ({ musicbrainz: { baseUrl: 'mb' }, coverArt: { baseUrl: 'caa' } }),
}))

describe('music index', () => {
  it('uses the indexed canonical album for later files addressed by a merged MBID', async () => {
    const old = 'musicbrainz:release-group:11111111-1111-4111-8111-111111111111'
    const { deps, detailsSpy, albums } = fakeDeps()
    await indexArchivedMusicFile(deps, archived({ mediaKey: old }))
    await indexArchivedMusicFile(deps, archived({ mediaKey: old, objectKey: 'second.flac' }))
    expect(detailsSpy).toHaveBeenCalledOnce()
    expect(albums).toMatchObject([{ albumKey: ALBUM_KEY, requestedKey: old }])
  })

  it('places an album file on its track and reads MusicBrainz once per album [spec: music/album-auto-library]', async () => {
    const { deps, files, detailsSpy } = fakeDeps()
    expect(await albumArchiveFolder(deps, ALBUM_KEY)).toBe('Music/Radiohead/OK Computer (1997)')
    expect(await indexArchivedMusicFile(deps, archived())).toBe(true)
    expect(
      await indexArchivedMusicFile(deps, archived({ objectKey: 'Music/x/01 Airbag.mp3', fileName: '01 Airbag.mp3' })),
    ).toBe(true)
    expect(detailsSpy).toHaveBeenCalledTimes(1)
    expect(files.map((file) => [file.trackNumber, file.title, file.format, file.durationMs])).toEqual([
      [2, 'Paranoid Android', 'flac', 2000],
      [1, 'Airbag', 'mp3', 1000],
    ])
  })

  it('files a connector song on the MusicBrainz track it was matched to, and leaves an unmatched one out [spec: music/playlist-song-in-library]', async () => {
    const RECORDING = 'musicbrainz:recording:paranoid'
    const { deps, files, songs } = fakeDeps(async () =>
      album({
        media: [
          {
            position: 1,
            format: 'CD',
            title: null,
            trackCount: 2,
            tracks: [
              { position: 1, number: '1', title: 'Airbag', lengthMs: 1000, recordingMediaKey: null, isrcs: [] },
              {
                position: 2,
                number: '2',
                title: 'Paranoid Android',
                lengthMs: 2000,
                recordingMediaKey: RECORDING,
                isrcs: [],
              },
            ],
          },
        ] as unknown as MusicAlbumDetails['media'],
      }),
    )
    songs.set('netease:track:1', { status: 'matched', recordingKey: RECORDING, albumKey: ALBUM_KEY })
    songs.set('netease:track:2', { status: 'not_found', recordingKey: null, albumKey: null })
    // The connector names the file its own way; the match, not the name, places it.
    const song = archived({
      mediaKey: 'netease:track:1',
      objectKey: 'Music/Radiohead/OK Computer (1997)/07 偏执的安卓.flac',
      fileName: '07 偏执的安卓.flac',
      category: 'airkino:music',
    })
    expect(await musicTrackAlbumKey(deps, { resourceKind: 'music_track', resourceKey: 'netease:track:1' })).toBe(
      ALBUM_KEY,
    )
    expect(await musicTrackAlbumKey(deps, { resourceKind: 'music_track', resourceKey: 'netease:track:2' })).toBeNull()
    expect(await indexArchivedMusicFile(deps, song)).toBe(true)
    expect(files.map((file) => [file.trackNumber, file.title, file.recordingKey, file.format])).toEqual([
      [2, 'Paranoid Android', RECORDING, 'flac'],
    ])
    expect(
      await indexArchivedMusicFile(deps, { ...song, mediaKey: 'netease:track:2', objectKey: 'Music/x/a.flac' }),
    ).toBe(false)
    expect(files).toHaveLength(1)
  })

  it("keeps the resolution a lossless file's release names", async () => {
    const { deps, files } = fakeDeps()
    await indexArchivedMusicFile(deps, archived({ releaseTitle: 'Radiohead - OK Computer [FLAC 16bit-44.1kHz]' }))
    expect(files[0]).toMatchObject({ bitDepth: 16, sampleRateHz: 44100 })
  })

  it('leaves out files that are not album tracks', async () => {
    const { deps, files } = fakeDeps()
    expect(await indexArchivedMusicFile(deps, archived({ mediaKey: 'tmdb:movie:550' }))).toBe(false)
    expect(
      await indexArchivedMusicFile(
        deps,
        archived({ fileName: 'cover.jpg', objectKey: 'cover.jpg', contentType: null }),
      ),
    ).toBe(false)
    expect(files).toEqual([])
  })

  it('names an album folder without a year or artist, and gives up when MusicBrainz fails', async () => {
    const plain = fakeDeps(async () => album({ releaseYear: null, artist: null, artists: [] }))
    expect(await albumArchiveFolder(plain.deps, `musicbrainz:release:${GROUP}`)).toBe(
      'Music/Unknown Artist/OK Computer',
    )
    const failing = fakeDeps(async () => {
      throw new Error('down')
    })
    expect(await albumArchiveFolder(failing.deps, ALBUM_KEY)).toBeNull()
  })

  it('lists albums, artists and tracks, grouping artists MusicBrainz does not credit by name [spec: music/artwork-kept]', async () => {
    const { deps } = fakeDeps(async (key) =>
      key === ALBUM_KEY
        ? album()
        : album({
            releaseGroupMbid: '00000000-0000-4000-8000-000000000000',
            title: 'Demo',
            artist: 'Garage Band',
            artists: [{ id: null, name: 'Garage Band', joinPhrase: '' }],
          }),
    )
    await indexArchivedMusicFile(deps, archived())
    await indexArchivedMusicFile(deps, archived({ objectKey: 'a/01 Airbag.flac', fileName: '01 Airbag.flac' }))
    await indexArchivedMusicFile(
      deps,
      archived({ mediaKey: 'musicbrainz:release-group:00000000-0000-4000-8000-000000000000', objectKey: 'b/01 x.mp3' }),
    )

    const albums = await listLibraryAlbums(deps)
    expect(albums.map((item) => [item.title, item.trackCount, item.formats, item.durationMs])).toEqual([
      ['OK Computer', 2, ['flac'], 3000],
      ['Demo', 1, ['mp3'], 1000],
    ])
    expect(await listLibraryArtists(deps)).toEqual([
      { artistKey: null, name: 'Garage Band', albumCount: 1, trackCount: 1, coverUrl: 'https://cover/250' },
      {
        artistKey: 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711',
        name: 'Radiohead',
        albumCount: 1,
        trackCount: 2,
        coverUrl: 'https://cover/250',
      },
    ])
    const tracks = await listLibraryTracks(deps, links)
    expect(tracks[0].streamUrl).toBe(`/api/music-library/tracks/${tracks[0].id}/stream`)
    const details = await getLibraryAlbum(deps, ALBUM_KEY, links)
    expect(details?.tracks.map((track) => track.title)).toEqual(['Paranoid Android', 'Airbag'])
    expect(await getLibraryAlbum(deps, 'musicbrainz:release-group:none', links)).toBeNull()
  })

  it('groups two albums by one credited artist', async () => {
    const { deps } = fakeDeps(async (key) =>
      key === ALBUM_KEY ? album() : album({ releaseGroupMbid: '00000000-0000-4000-8000-000000000001', title: 'Kid A' }),
    )
    await indexArchivedMusicFile(deps, archived())
    await indexArchivedMusicFile(
      deps,
      archived({
        mediaKey: 'musicbrainz:release-group:00000000-0000-4000-8000-000000000001',
        objectKey: 'k/01 x.flac',
      }),
    )
    expect(await listLibraryArtists(deps)).toEqual([expect.objectContaining({ albumCount: 2, trackCount: 2 })])
  })

  it('backfills unindexed album files and counts the ones that fail', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { deps, unindexed, files } = fakeDeps(async (key) => {
      if (key.includes('release:')) throw new Error('down')
      return album()
    })
    unindexed.push(archived(), archived({ mediaKey: `musicbrainz:release:${GROUP}`, objectKey: 'z/01 a.flac' }))
    expect(await backfillMusicFiles(deps)).toEqual({ indexed: 1, failed: 1 })
    expect(files).toHaveLength(1)
    expect(warn).toHaveBeenCalledOnce()
  })

  it('refuses to open a track the index does not hold', async () => {
    const { deps } = fakeDeps()
    await expect(openLibraryTrack(deps, 'secret', { trackId: 'missing', method: 'GET' })).rejects.toThrow(
      'Track not found',
    )
  })

  it('skips backfillMusicFiles during cooldown and stops immediately on MetadataBusyError', async () => {
    const NOW = Date.UTC(2026, 11, 5, 12)
    const settings = new Map<string, string>()
    const extendMetadataCooldown = vi.fn(async (until: number) => {
      settings.set('metadata_busy_until', String(until))
    })
    const instanceSettingsRepo = {
      async getMany(keys: string[]) {
        return Object.fromEntries(
          keys.flatMap((key) => (settings.has(key) ? [[key, settings.get(key) as string]] : [])),
        )
      },
      extendMetadataCooldown,
    } as unknown as InstanceSettingsRepo

    const base = fakeDeps(async () => {
      throw new MetadataBusyError(90)
    })
    base.unindexed.push(archived(), archived({ objectKey: 'second/01.flac' }))
    const deps = { ...base.deps, instanceSettingsRepo } as unknown as Deps

    // Active cooldown skips the entire backfill.
    settings.set('metadata_busy_until', String(NOW + 60_000))
    expect(await backfillMusicFiles(deps, NOW)).toEqual({ indexed: 0, failed: 0 })
    expect(base.detailsSpy).not.toHaveBeenCalled()

    // Mid-loop MetadataBusyError records cooldown and stops without trying the second file.
    settings.clear()
    expect(await backfillMusicFiles(deps, NOW)).toEqual({ indexed: 0, failed: 0 })
    expect(base.detailsSpy).toHaveBeenCalledTimes(1)
    expect(extendMetadataCooldown).toHaveBeenCalledWith(NOW + 90_000, NOW)
  })
})

describe('held album cover refresh', () => {
  function fixture() {
    const { deps } = fakeDeps()
    const existing = { id: 'held', albumKey: ALBUM_KEY }
    const listAlbumsDueForCover = vi.fn(async () => [existing])
    const updateAlbumCover = vi.fn(async () => {})
    const read = vi.fn(async () => ({ ...album(), degraded: false }))
    const extendMetadataCooldown = vi.fn(async () => {})
    const acquire = vi.fn(async (): Promise<{ acquired: boolean }> => ({ acquired: true }))
    const release = vi.fn(async () => {})
    Object.assign(deps, {
      musicDetail: { album: read },
      metadataCloud: { baseUrl: () => 'mb', providers: async () => ['deezer'] },
      instanceSettingsRepo: { getMany: async () => ({}), extendMetadataCooldown },
      dispatchLanesRepo: { acquire, release },
    })
    Object.assign(deps.musicLibraryRepo, { listAlbumsDueForCover, updateAlbumCover })
    return { deps, read, acquire, release, listAlbumsDueForCover, updateAlbumCover, extendMetadataCooldown }
  }

  it('reads due albums under a lease and writes a complete cover to the album itself', async () => {
    const { deps, read, release, listAlbumsDueForCover, updateAlbumCover } = fixture()
    await backfillMusicArtwork(deps, 100)
    expect(listAlbumsDueForCover).toHaveBeenCalledWith(100, ARTWORK_BACKFILL_ALBUM_LIMIT)
    expect(read).toHaveBeenCalledWith(GROUP, true)
    expect(updateAlbumCover).toHaveBeenCalledWith('held', 'https://cover/250', expect.any(Number))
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
    expect(updateAlbumCover.mock.calls).toEqual(Array.from({ length: 3 }, () => ['held', undefined, 86_400_100]))
  })

  it('stops when the lease is held or AirMeta asks for a cooldown', async () => {
    const { deps, read, listAlbumsDueForCover, updateAlbumCover, acquire, extendMetadataCooldown } = fixture()
    acquire.mockResolvedValueOnce({ acquired: false })
    await backfillMusicArtwork(deps, 100)
    expect(listAlbumsDueForCover).not.toHaveBeenCalled()
    listAlbumsDueForCover.mockResolvedValueOnce([
      { id: 'held', albumKey: ALBUM_KEY },
      { id: 'later', albumKey: ALBUM_KEY },
    ])
    read.mockRejectedValueOnce(new MetadataBusyError(30))
    await backfillMusicArtwork(deps, 100)
    expect(extendMetadataCooldown).toHaveBeenCalledWith(30_100, 100)
    expect(updateAlbumCover).toHaveBeenCalledExactlyOnceWith('held', undefined, 30_100)
    expect(read).toHaveBeenCalledOnce()
  })
})
