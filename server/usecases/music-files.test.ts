import type { ArchivedFile } from '@server/domain/media-file'
import type { MusicAlbumDetails, MusicBrainzMatch } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { ARTWORK_MISSING_RETRY_MS } from './music-artwork'
import {
  ARTWORK_BACKFILL_ALBUM_LIMIT,
  ARTWORK_BACKFILL_ARTIST_LIMIT,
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
  MusicArtworkRecord,
  MusicArtworkRepo,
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
    preferredRelease: null,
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
      return albums.find((item) => item.albumKey === key) ?? null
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
  resolveMusicTargets: async () => ({ musicbrainz: { baseUrl: 'mb' }, coverArt: { baseUrl: 'caa' } }),
}))

async function artworkFixture(NOW: number, total = ARTWORK_BACKFILL_ALBUM_LIMIT + 5) {
  const artworkRows = new Map<string, MusicArtworkRecord>()
  const musicArtworkRepo: MusicArtworkRepo = {
    async find(keys) {
      return new Map(
        keys.flatMap((key) => (artworkRows.has(key) ? [[key, artworkRows.get(key) as MusicArtworkRecord]] : [])),
      )
    },
    async save(records) {
      for (const record of records) artworkRows.set(record.subjectKey, record)
    },
  }
  const settings = new Map<string, string>()
  const instanceSettingsRepo = {
    async getMany(keys: string[]) {
      return Object.fromEntries(keys.flatMap((key) => (settings.has(key) ? [[key, settings.get(key) as string]] : [])))
    },
    async extendMetadataCooldown(until: number) {
      settings.set('metadata_busy_until', String(until))
    },
  } as unknown as InstanceSettingsRepo

  const base = fakeDeps(async (key) => {
    const mbid = key.split(':').pop() ?? '00000000-0000-4000-8000-000000000000'
    const idx = Number(mbid.split('-').pop())
    return album({
      mediaKey: key,
      mbid,
      releaseGroupMbid: mbid,
      title: `Album ${idx}`,
      artist: `Artist ${idx}`,
      artists: [
        { id: `11111111-1111-4111-8111-${String(idx).padStart(12, '0')}`, name: `Artist ${idx}`, joinPhrase: '' },
      ],
    })
  })
  for (let i = 0; i < total; i += 1) {
    const mbid = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    const key = `musicbrainz:release-group:${mbid}`
    await indexArchivedMusicFile(base.deps, archived({ mediaKey: key, objectKey: `f/${i}.flac` }), NOW)
  }

  const albumCovers = vi.fn(async (items: { key: string }[]): Promise<(null | undefined)[]> => items.map(() => null))
  const artistPhotos = vi.fn(async (items: { key: string }[]) =>
    items.map((item) => ({
      imageUrl: `https://cdn/${item.key}.jpg`,
      thumbnailUrl: `https://cdn/${item.key}-500.jpg`,
    })),
  )
  const deps = {
    ...base.deps,
    musicArtworkRepo,
    musicArtwork: { albumCovers, artistPhotos },
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => ['deezer'],
      batch: async () => [],
    },
    instanceSettingsRepo,
  } as unknown as Deps

  return { deps, total, artworkRows, settings, albumCovers, artistPhotos }
}

describe('music index', () => {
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

  it('lists albums, artists and tracks, grouping artists MusicBrainz does not credit by name', async () => {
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

  it('resolves library covers and photos on entry and lazily in one batch, then serves kept artwork with 0 reads [spec: music/artwork-kept]', async () => {
    const NOW = Date.UTC(2026, 11, 5, 12)
    const artworkRows = new Map<string, MusicArtworkRecord>()
    const musicArtworkRepo: MusicArtworkRepo = {
      async find(keys) {
        return new Map(
          keys.flatMap((key) => (artworkRows.has(key) ? [[key, artworkRows.get(key) as MusicArtworkRecord]] : [])),
        )
      },
      async save(records) {
        for (const record of records) artworkRows.set(record.subjectKey, record)
      },
    }
    const albumCovers = vi.fn(async (items: { key: string }[]) =>
      items.map((item) => ({
        imageUrl: `https://cdn/${item.key}-xl.jpg`,
        thumbnailUrl: `https://cdn/${item.key}-500.jpg`,
      })),
    )
    const artistPhotos = vi.fn(async (items: { key: string }[]) =>
      items.map((item) => ({
        imageUrl: `https://cdn/${item.key}-xl.jpg`,
        thumbnailUrl: `https://cdn/${item.key}-500.jpg`,
      })),
    )
    const settings = new Map<string, string>()
    const instanceSettingsRepo = {
      async getMany(keys: string[]) {
        return Object.fromEntries(
          keys.flatMap((key) => (settings.has(key) ? [[key, settings.get(key) as string]] : [])),
        )
      },
      async extendMetadataCooldown(until: number) {
        settings.set('metadata_busy_until', String(until))
      },
    } as unknown as InstanceSettingsRepo

    const secondKey = 'musicbrainz:release-group:00000000-0000-4000-8000-000000000002'
    const base = fakeDeps(async (key) =>
      key === ALBUM_KEY
        ? album()
        : album({
            mediaKey: secondKey,
            mbid: '00000000-0000-4000-8000-000000000002',
            releaseGroupMbid: '00000000-0000-4000-8000-000000000002',
            title: 'Kid A',
            artist: 'Radiohead',
            artists: [{ id: 'a74b1b7f-71a5-4011-9441-d0b5e4122711', name: 'Radiohead', joinPhrase: '' }],
          }),
    )
    const deps = {
      ...base.deps,
      musicArtworkRepo,
      dispatchLanesRepo: {
        acquire: async () => ({ acquired: true }),
        release: async () => {},
      },
      musicArtwork: { albumCovers, artistPhotos },
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['deezer'],
        batch: async () => [],
      },
      instanceSettingsRepo,
    } as unknown as Deps

    // Album 1 enters the library: its cover and artist photo are resolved and kept immediately.
    await indexArchivedMusicFile(deps, archived(), NOW)
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(artistPhotos).toHaveBeenCalledTimes(1)

    // Viewing library albums and artists now makes 0 AirMeta reads.
    albumCovers.mockClear()
    artistPhotos.mockClear()
    const firstAlbums = await listLibraryAlbums(deps, NOW + 1000)
    const firstArtists = await listLibraryArtists(deps, NOW + 1000)
    expect(firstAlbums[0]?.coverUrl).toBe(`https://cdn/${ALBUM_KEY}-500.jpg`)
    expect(firstArtists[0]?.coverUrl).toBe(
      'https://cdn/musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711-500.jpg',
    )
    expect(albumCovers).not.toHaveBeenCalled()
    expect(artistPhotos).not.toHaveBeenCalled()

    // Expired artwork is still displayed without refreshing it in the foreground.
    await listLibraryAlbums(deps, NOW + 90 * 86_400_000)
    await listLibraryArtists(deps, NOW + 90 * 86_400_000)
    expect(albumCovers).not.toHaveBeenCalled()
    expect(artistPhotos).not.toHaveBeenCalled()

    // Album 2 enters while AirMeta is cooling down: indexing succeeds without resolving artwork yet.
    settings.set('metadata_busy_until', String(NOW + 60_000))
    await indexArchivedMusicFile(deps, archived({ mediaKey: secondKey, objectKey: 'k/01.flac' }), NOW + 2000)
    expect(albumCovers).not.toHaveBeenCalled()

    // First view after cooldown resolves ONLY unknown Album 2 in one batch, then keeps it.
    settings.clear()
    const withSecond = await listLibraryAlbums(deps, NOW + 70_000)
    expect(withSecond).toHaveLength(2)
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toEqual([{ key: secondKey, title: 'Kid A', artist: 'Radiohead' }])

    // Repeat view makes 0 reads.
    albumCovers.mockClear()
    await listLibraryAlbums(deps, NOW + 80_000)
    expect(albumCovers).not.toHaveBeenCalled()
  })

  it('bounds artwork backfill per run, skips fresh missing items, and yields to AirMeta cooldown', async () => {
    const NOW = Date.UTC(2026, 11, 5, 12)
    const { deps, artworkRows, settings, albumCovers, artistPhotos } = await artworkFixture(NOW)

    // During cooldown: 0 reads.
    settings.set('metadata_busy_until', String(NOW + 60_000))
    expect(await backfillMusicArtwork(deps, NOW)).toEqual({ albums: 0, artists: 0 })
    expect(albumCovers).not.toHaveBeenCalled()
    expect(artistPhotos).not.toHaveBeenCalled()

    // After cooldown: bounded to ARTWORK_BACKFILL_ALBUM_LIMIT and ARTWORK_BACKFILL_ARTIST_LIMIT.
    settings.clear()
    expect(await backfillMusicArtwork(deps, NOW)).toEqual({
      albums: ARTWORK_BACKFILL_ALBUM_LIMIT,
      artists: ARTWORK_BACKFILL_ARTIST_LIMIT,
    })
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toHaveLength(ARTWORK_BACKFILL_ALBUM_LIMIT)
    expect(artistPhotos).toHaveBeenCalledTimes(1)
    expect(artistPhotos.mock.calls[0]?.[0]).toHaveLength(ARTWORK_BACKFILL_ARTIST_LIMIT)

    // Second run processes ONLY the remaining 5; the 25 'missing' albums are skipped until retry time.
    albumCovers.mockClear()
    artistPhotos.mockClear()
    expect(await backfillMusicArtwork(deps, NOW + 1000)).toEqual({ albums: 5, artists: 5 })
    expect(albumCovers.mock.calls[0]?.[0]).toHaveLength(5)
    expect(artistPhotos.mock.calls[0]?.[0]).toHaveLength(5)

    // Third run within retry window: nothing to do.
    albumCovers.mockClear()
    artistPhotos.mockClear()
    expect(await backfillMusicArtwork(deps, NOW + 2000)).toEqual({ albums: 0, artists: 0 })
    expect(albumCovers).not.toHaveBeenCalled()

    // After missing retry window expires, missing albums are retried (still bounded).
    expect(await backfillMusicArtwork(deps, NOW + ARTWORK_MISSING_RETRY_MS + 1000)).toEqual({
      albums: ARTWORK_BACKFILL_ALBUM_LIMIT,
      artists: 0,
    })

    // Stops between album batch and artist batch if album batch triggers cooldown.
    artworkRows.clear()
    albumCovers.mockImplementationOnce(async (items: { key: string }[]) => {
      settings.set('metadata_busy_until', String(NOW + 60_000))
      return items.map(() => undefined)
    })
    artistPhotos.mockClear()
    expect(await backfillMusicArtwork(deps, NOW)).toEqual({ albums: ARTWORK_BACKFILL_ALBUM_LIMIT, artists: 0 })
    expect(artistPhotos).not.toHaveBeenCalled()
  })

  it.each([
    ['albums', (deps: Deps) => listLibraryAlbums(deps), 'albumCovers'],
    ['artists', (deps: Deps) => listLibraryArtists(deps), 'artistPhotos'],
    ['tracks', (deps: Deps) => listLibraryTracks(deps, links), 'albumCovers'],
  ] as const)('fills artwork beyond the %s view cap in a deferred batch', async (_view, list, provider) => {
    const fixture = await artworkFixture(Date.now())
    const { deps, total } = fixture
    const reads = fixture[provider]
    const jobs: (() => Promise<void>)[] = []
    const viewDeps = { ...deps, defer: (job: () => Promise<void>) => jobs.push(job) }

    await list(viewDeps)
    expect(reads.mock.calls.map(([items]) => items.length)).toEqual([24])
    expect(jobs).toHaveLength(1)
    await jobs.shift()?.()
    expect(reads.mock.calls.map(([items]) => items.length)).toEqual([24, total - 24])
    await list(viewDeps)
    expect(reads).toHaveBeenCalledTimes(2)
    expect(jobs).toHaveLength(0)
  })

  it('refreshes an expired album-detail cover in deferred work and queues nothing while fresh or before retry time', async () => {
    const now = Date.now()
    const { deps, artworkRows, albumCovers } = await artworkFixture(now, 1)
    const key = 'musicbrainz:release-group:00000000-0000-4000-8000-000000000000'
    const jobs: (() => Promise<void>)[] = []
    const viewDeps = { ...deps, defer: (job: () => Promise<void>) => jobs.push(job) }
    artworkRows.set(key, {
      subjectKey: key,
      status: 'found',
      imageUrl: 'https://covers/old.jpg',
      thumbnailUrl: 'https://covers/old.jpg',
      checkedAt: now - 5000,
      expiresAt: now - 1,
    })
    expect((await getLibraryAlbum(viewDeps, key, links))?.album.coverUrl).toBe('https://covers/old.jpg')
    expect(albumCovers).not.toHaveBeenCalled()
    expect(jobs).toHaveLength(1)
    await jobs.shift()?.()
    expect(albumCovers).toHaveBeenCalledOnce()
    await getLibraryAlbum(viewDeps, key, links)
    expect(albumCovers).toHaveBeenCalledOnce()
    expect(jobs).toHaveLength(0)
    await getLibraryAlbum(viewDeps, key, links, Date.now() + ARTWORK_MISSING_RETRY_MS + 1000)
    expect(jobs).toHaveLength(1)
    await jobs.shift()?.()
    expect(albumCovers).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['covers', (deps: Deps) => listLibraryAlbums(deps), 'albumCovers'],
    ['photos', (deps: Deps) => listLibraryArtists(deps), 'artistPhotos'],
  ] as const)('records AirMeta cooldown from deferred %s', async (_view, list, provider) => {
    const fixture = await artworkFixture(Date.now())
    const { deps, settings } = fixture
    const reads = fixture[provider]
    const jobs: (() => Promise<void>)[] = []
    const viewDeps = { ...deps, defer: (job: () => Promise<void>) => jobs.push(job) }
    await list(viewDeps)
    reads.mockRejectedValueOnce(new MetadataBusyError(60))
    await jobs.shift()?.()
    expect(Number(settings.get('metadata_busy_until'))).toBeGreaterThan(Date.now())
    await list(viewDeps)
    await jobs.shift()?.()
    expect(reads).toHaveBeenCalledTimes(2)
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
