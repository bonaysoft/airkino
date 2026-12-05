import { encryptConnectorCredentials } from '@server/domain/connector-credentials'
import type { RecordingCandidate } from '@server/domain/music-match'
import type { Env } from '@server/env'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { withMusicArtwork } from './music-artwork'
import { startSourceSongDownload } from './music-downloads'
import { fillingSongBySong, fulfilAlbumFromSources, fulfilFollowedArtist, fulfilSongRequest } from './music-fulfilment'
import {
  type ImportedMusicTrack,
  type MusicArtworkRecord,
  type MusicArtworkRepo,
  type MusicProvider,
  MusicProviderError,
  MusicResourceUnavailableError,
  type MusicSourceRecord,
  type RequestRecord,
} from './ports'

vi.mock('./media-sources', () => ({
  resolveMusicTargets: async () => ({ musicbrainz: { baseUrl: 'mb' }, coverArt: { baseUrl: 'caa' } }),
}))
vi.mock('./music-downloads', () => ({
  startSourceSongDownload: vi.fn(async (_deps, _env, input: { track: { title: string }; idempotencyKey: string }) => ({
    id: `download-${input.idempotencyKey}`,
    idempotencyKey: input.idempotencyKey,
    spec: { title: `${input.track.title}.mp3` },
  })),
}))
vi.mock('./notifications', () => ({ notifyDownloadCompleted: vi.fn(async () => undefined) }))

const SECRET = 'music-fulfilment-test-secret-at-least-32-chars'
const env = { connectorCredentialsSecret: SECRET } as unknown as Env
const NOW = Date.parse('2026-12-04T00:00:00.000Z')
const REC = '11111111-1111-4111-8111-111111111111'
const REC2 = '22222222-2222-4222-8222-222222222222'
const RG = '33333333-3333-4333-8333-333333333333'
const ARTIST = '44444444-4444-4444-8444-444444444444'

function request(mediaKey: string, overrides: Partial<RequestRecord> = {}): RequestRecord {
  return {
    id: 'request-1',
    requestedByUserId: 'member-1',
    requesterName: 'Member',
    mediaKey,
    seasonNumber: null,
    bookFormat: null,
    status: 'approved',
    rejectionReason: null,
    downloadId: null,
    download: null,
    downloadOwnerId: null,
    display: { title: 'x', year: null, imageUrl: null },
    follow: false,
    followScope: null,
    followFormat: null,
    followKnown: null,
    fulfilment: null,
    fulfilmentMessage: null,
    fulfilmentDetail: null,
    lastSearchedAt: null,
    nextSearchAt: null,
    nextAirDate: null,
    release: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

function neteaseSong(id: string, title: string, durationMs = 383_000): ImportedMusicTrack {
  return {
    provider: 'netease',
    externalId: id,
    mediaKey: `netease:track:${id}`,
    title,
    artists: ['Radiohead'],
    release: null,
    coverUrl: null,
    durationMs,
    isrcs: [],
  }
}

const candidate: RecordingCandidate = {
  mbid: REC,
  title: 'Paranoid Android',
  disambiguation: null,
  artists: ['Radiohead'],
  lengthMs: 383_500,
  releases: [
    {
      releaseGroupMbid: RG,
      title: 'OK Computer',
      primaryType: 'Album',
      secondaryTypes: [],
      status: 'Official',
      date: '1997-05-21',
    },
  ],
}

async function fixture(
  options: {
    search?: (query: string) => Promise<ImportedMusicTrack[]>
    held?: string[]
    downloads?: Array<{ idempotencyKey: string; status: string }>
    sources?: Array<Partial<MusicSourceRecord>>
    known?: { recordingKey: string | null }
  } = {},
) {
  const credentialsEncrypted = await encryptConnectorCredentials(SECRET, ['MUSIC_U=x'])
  const searchSongs = vi.fn(options.search ?? (async () => [neteaseSong('1', 'Paranoid Android')]))
  // The repository lists live sources in their order.
  const sources = (options.sources ?? [{ id: 's-netease' }])
    .map((item) => ({
      platform: 'netease',
      enabled: true,
      status: 'connected',
      priority: 1,
      credentialsEncrypted,
      ...item,
    }))
    .sort((a, b) => a.priority - b.priority)
  const open = vi.fn((credentials: unknown) => ({ searchSongs, credentials }))
  const platform = { capabilities: ['profiles', 'download'], open }
  const requestsRepo = {
    attachDownload: vi.fn(async () => true),
    setFulfilment: vi.fn(async () => undefined),
    transition: vi.fn(async () => request('x', { status: 'completed' })),
    listForRequester: vi.fn(async () => [] as RequestRecord[]),
    create: vi.fn(async (input: { id: string; mediaKey: string }) => request(input.mediaKey, { id: input.id })),
  }
  const deps = {
    musicProvider: {
      recording: vi.fn(async () => ({
        mediaKey: `musicbrainz:recording:${REC}`,
        title: 'Paranoid Android',
        artists: [{ id: null, name: 'Radiohead', joinPhrase: '' }],
        durationMs: 383_500,
        isrcs: [],
        albumEditions: [],
      })),
      findRecordings: vi.fn(async () => [candidate]),
      details: vi.fn(async () => ({
        releaseGroupMbid: RG,
        artists: [{ id: null, name: 'Radiohead', joinPhrase: '' }],
        media: [
          {
            position: 1,
            format: null,
            title: null,
            trackCount: 2,
            tracks: [
              {
                position: 1,
                number: '1',
                title: 'Paranoid Android',
                lengthMs: 383_500,
                recordingMbid: REC,
                recordingMediaKey: null,
                isrcs: [],
              },
              {
                position: 2,
                number: '2',
                title: 'Airbag',
                lengthMs: 284_000,
                recordingMbid: REC2,
                recordingMediaKey: null,
                isrcs: [],
              },
            ],
          },
        ],
      })),
      artist: vi.fn(async () => ({
        mediaKey: `musicbrainz:artist:${ARTIST}`,
        albums: [
          {
            mediaKey: 'musicbrainz:release-group:old',
            title: 'Old',
            releaseYear: '1997',
            firstReleaseDate: '1997-05-21',
            coverArt: { frontThumbnailUrl: null, frontUrl: null },
          },
          {
            mediaKey: 'musicbrainz:release-group:new',
            title: 'New',
            releaseYear: '2026',
            firstReleaseDate: '2026-12-10',
            coverArt: { frontThumbnailUrl: 't', frontUrl: 'f' },
          },
        ],
      })),
    },
    musicLibraryRepo: {
      listTracks: vi.fn(async () =>
        (options.held ?? []).map((mbid) => ({ recordingKey: `musicbrainz:recording:${mbid}` })),
      ),
      findAlbum: vi.fn(async () => null),
    },
    downloadsRepo: { listByIdempotencyPrefix: vi.fn(async () => options.downloads ?? []) },
    // A member's own NetEase sign-in: never read to fetch audio.
    connectorsRepo: { listEnabled: vi.fn(async () => []), findByKind: vi.fn(), get: vi.fn() },
    musicSourcesRepo: {
      list: vi.fn(async () => sources),
      update: vi.fn(async () => null),
    },
    musicPlatforms: new Map([
      ['netease', { id: 'netease', ...platform }],
      ['qq', { id: 'qq', ...platform }],
      ['profiles-only', { id: 'profiles-only', capabilities: ['profiles'], open }],
    ]),
    musicCollectionsRepo: {
      saveSourceTrack: vi.fn(async (input: ImportedMusicTrack) => ({ ...input, id: `track-${input.externalId}` })),
      getTrackByMediaKey: vi.fn(async () =>
        options.known ? { musicbrainz: { status: 'matched', albumKey: null, ...options.known } } : null,
      ),
    },
    requestsRepo,
  } as unknown as Deps
  return { deps, requestsRepo, searchSongs, open }
}

beforeEach(() => {
  vi.mocked(startSourceSongDownload).mockClear()
})

describe('song requests [spec: music/song-from-source]', () => {
  it('fetches the song from a music source, filed under its MusicBrainz album, and that download completes the request', async () => {
    const f = await fixture({
      search: async () => [neteaseSong('9', 'Paranoid Android (Live)'), neteaseSong('1', 'Paranoid Android')],
    })

    const outcome = await fulfilSongRequest(f.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)

    expect(outcome).toEqual({ kind: 'started', downloadIds: [`download-request:request-1:${NOW}`] })
    expect(f.searchSongs).toHaveBeenCalledWith('Paranoid Android Radiohead')
    expect(f.deps.musicCollectionsRepo.saveSourceTrack).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: '1' }),
      expect.objectContaining({
        recordingKey: `musicbrainz:recording:${REC}`,
        albumKey: `musicbrainz:release-group:${RG}`,
      }),
    )
    expect(f.requestsRepo.attachDownload).toHaveBeenCalledWith(
      'request-1',
      `download-request:request-1:${NOW}`,
      NOW,
      expect.objectContaining({ nextSearchAt: null }),
    )
  })

  it('completes at once when the library holds the song', async () => {
    const f = await fixture({ held: [REC] })
    await fulfilSongRequest(f.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)
    expect(f.requestsRepo.transition).toHaveBeenCalledWith('request-1', 'approved', { status: 'completed' }, NOW)
    expect(startSourceSongDownload).not.toHaveBeenCalled()
  })

  it('searches the sources that are on in their order, and passes one that cannot serve the full song', async () => {
    vi.mocked(startSourceSongDownload).mockRejectedValueOnce(new MusicResourceUnavailableError('VIP only.'))
    const f = await fixture({
      sources: [
        { id: 's-second', platform: 'qq', priority: 2 },
        { id: 's-first', platform: 'netease', priority: 1 },
      ],
    })

    await fulfilSongRequest(f.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)
    const tried = vi.mocked(startSourceSongDownload).mock.calls.map(([, , input]) => input.source.source.id)
    expect(tried).toEqual(['s-first', 's-second'])
    // The song is fetched with the source's account, never a member's own sign-in.
    expect(f.open).toHaveBeenCalledWith(['MUSIC_U=x'])
    expect(f.deps.connectorsRepo.listEnabled).not.toHaveBeenCalled()
    expect(f.deps.connectorsRepo.findByKind).not.toHaveBeenCalled()
  })

  it('skips sources that are off, signed out or cannot download, and marks one whose sign-in cannot be read', async () => {
    const f = await fixture({
      sources: [
        { id: 's-off', platform: 'netease', enabled: false },
        { id: 's-signed-out', platform: 'qq', status: 'reauth_required' },
        { id: 's-profiles', platform: 'profiles-only' },
      ],
    })
    expect(await fulfilSongRequest(f.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)).toEqual({
      kind: 'waiting',
      message: 'no-release',
    })
    expect(f.searchSongs).not.toHaveBeenCalled()

    // A source whose last check failed is still a source.
    const failing = await fixture({ sources: [{ id: 's-error', status: 'error' }] })
    await fulfilSongRequest(failing.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)
    expect(vi.mocked(startSourceSongDownload).mock.calls.map(([, , input]) => input.source.source.id)).toEqual([
      's-error',
    ])

    // Sealed with another secret: the source waits for the administrator, and the next one is searched.
    vi.mocked(startSourceSongDownload).mockClear()
    const unreadable = await fixture({
      sources: [
        {
          id: 's-old-secret',
          platform: 'qq',
          priority: 1,
          credentialsEncrypted: await encryptConnectorCredentials('an-older-connector-secret-of-32-characters', [
            'MUSIC_U=x',
          ]),
        },
        { id: 's-netease', platform: 'netease', priority: 2 },
      ],
    })
    await fulfilSongRequest(unreadable.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)
    expect(vi.mocked(startSourceSongDownload).mock.calls.map(([, , input]) => input.source.source.id)).toEqual([
      's-netease',
    ])
    expect(unreadable.deps.musicSourcesRepo.update).toHaveBeenCalledWith(
      's-old-secret',
      expect.objectContaining({ status: 'reauth_required' }),
      expect.any(Number),
    )

    // A sign-in stored in a form Airkino does not know is an error, not a source to pass over.
    const malformed = await fixture({ sources: [{ id: 's-bad', credentialsEncrypted: 'v0.bad' }] })
    await expect(
      fulfilSongRequest(malformed.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000),
    ).rejects.toThrow('unsupported format')
  })

  it('passes a source whose search fails and fetches the song from the next', async () => {
    const f = await fixture({
      sources: [
        { id: 's-first', platform: 'netease', priority: 1 },
        { id: 's-second', platform: 'qq', priority: 2 },
      ],
    })
    f.searchSongs.mockRejectedValueOnce(new Error('NetEase is down.'))

    const outcome = await fulfilSongRequest(f.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)

    expect(outcome).toEqual({ kind: 'started', downloadIds: [`download-request:request-1:${NOW}`] })
    const tried = vi.mocked(startSourceSongDownload).mock.calls.map(([, , input]) => input.source.source.id)
    expect(tried).toEqual(['s-second'])
  })

  it('waits when no source has the song, or no source is set up', async () => {
    const none = await fixture({ search: async () => [neteaseSong('5', 'Another Song')] })
    expect(await fulfilSongRequest(none.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)).toEqual({
      kind: 'waiting',
      message: 'no-release',
    })
    const unset = await fixture({ sources: [] })
    expect(await fulfilSongRequest(unset.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)).toEqual({
      kind: 'waiting',
      message: 'no-release',
    })
  })

  it('does not take a source song a playlist matched to another recording, nor change its match', async () => {
    const f = await fixture({ known: { recordingKey: 'musicbrainz:recording:someone-else' } })
    const outcome = await fulfilSongRequest(f.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)
    expect(outcome).toEqual({ kind: 'waiting', message: 'no-release' })
    expect(f.deps.musicCollectionsRepo.saveSourceTrack).not.toHaveBeenCalled()
  })
})

describe('when MusicBrainz is busy [spec: music/song-from-source]', () => {
  it('asks once, and leaves the song for the next run as it stands when MusicBrainz cannot answer', async () => {
    const f = await fixture()
    const busy = new MusicProviderError('busy', 503, 'MUSICBRAINZ_REQUEST_FAILED')
    const recording = vi.mocked(f.deps.musicProvider.recording)
    recording.mockRejectedValue(busy)
    expect(await fulfilSongRequest(f.deps, env, request(`musicbrainz:recording:${REC}`), NOW, 3_600_000)).toEqual({
      kind: 'skipped',
    })
    expect(recording).toHaveBeenCalledOnce()
    expect(f.requestsRepo.setFulfilment).toHaveBeenCalledWith(
      'request-1',
      { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: NOW, nextSearchAt: NOW + 30 * 60 * 1000 },
      NOW,
    )

    vi.mocked(f.deps.musicProvider.details).mockRejectedValue(busy)
    expect(await fulfilAlbumFromSources(f.deps, env, request(`musicbrainz:release-group:${RG}`), NOW, 1)).toEqual({
      kind: 'skipped',
    })
    expect(f.deps.musicProvider.details).toHaveBeenCalledOnce()
    expect(startSourceSongDownload).not.toHaveBeenCalled()
  })
})

describe('albums no indexer has [spec: music/album-from-source]', () => {
  it('fetches each song the library does not hold and that is not on its way', async () => {
    const f = await fixture({
      search: async (query) =>
        query.startsWith('Airbag') ? [neteaseSong('2', 'Airbag', 284_000)] : [neteaseSong('1', 'Paranoid Android')],
      downloads: [{ idempotencyKey: `request:request-1:song:${REC}:1`, status: 'running' }],
    })

    const outcome = await fulfilAlbumFromSources(f.deps, env, request(`musicbrainz:release-group:${RG}`), NOW, 1)

    expect(outcome).toEqual({ kind: 'started', downloadIds: [`download-request:request-1:song:${REC2}:${NOW}`] })
    expect(await fillingSongBySong(f.deps, request(`musicbrainz:release-group:${RG}`))).toBe(true)
  })

  it('starts further along the album each run, so a song no source serves does not hold up the rest', async () => {
    const f = await fixture({
      search: async (query) => (query.startsWith('Airbag') ? [neteaseSong('2', 'Airbag', 284_000)] : []),
    })
    const step = 30 * 60 * 1000
    // Paranoid Android is served nowhere; Airbag is tried in this run as well, and first in the next.
    const first = await fulfilAlbumFromSources(f.deps, env, request(`musicbrainz:release-group:${RG}`), 0, 1)
    expect(first).toEqual({ kind: 'started', downloadIds: [`download-request:request-1:song:${REC2}:0`] })
    vi.mocked(startSourceSongDownload).mockClear()
    f.searchSongs.mockClear()
    await fulfilAlbumFromSources(f.deps, env, request(`musicbrainz:release-group:${RG}`), step, 1)
    expect(f.searchSongs.mock.calls[0]?.[0]).toBe('Airbag Radiohead')
  })

  it('completes the album once the library holds every song', async () => {
    const f = await fixture({ held: [REC, REC2] })
    await fulfilAlbumFromSources(f.deps, env, request(`musicbrainz:release-group:${RG}`), NOW, 1)
    expect(f.requestsRepo.transition).toHaveBeenCalledWith('request-1', 'approved', { status: 'completed' }, NOW)
  })
})

describe('followed artists [spec: music/artist-follow]', () => {
  it('requests the albums released from the day of the follow, approved, and checks again a day later', async () => {
    const f = await fixture()
    const made = await fulfilFollowedArtist(
      f.deps,
      request(`musicbrainz:artist:${ARTIST}`, { follow: true, followScope: 'new' }),
      NOW,
    )

    expect(made).toHaveLength(1)
    // It is searched by the next scheduled run.
    expect(f.requestsRepo.setFulfilment).toHaveBeenCalledWith(
      made[0],
      expect.objectContaining({ nextSearchAt: NOW }),
      NOW,
    )
    expect(f.requestsRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        requestedByUserId: 'member-1',
        mediaKey: 'musicbrainz:release-group:new',
        status: 'approved',
      }),
    )
    expect(f.requestsRepo.setFulfilment).toHaveBeenCalledWith(
      'request-1',
      expect.objectContaining({ nextSearchAt: NOW + 24 * 60 * 60 * 1000 }),
      NOW,
    )
  })

  it('requests every album with the scope `all`, but not one already requested or withdrawn', async () => {
    const f = await fixture()
    f.requestsRepo.listForRequester.mockResolvedValue([request('musicbrainz:release-group:new')])
    await fulfilFollowedArtist(
      f.deps,
      request(`musicbrainz:artist:${ARTIST}`, { follow: true, followScope: 'all' }),
      NOW,
    )
    expect(f.requestsRepo.listForRequester).toHaveBeenCalledWith('member-1', expect.any(Array), {
      includeWithdrawn: true,
    })
    expect(f.requestsRepo.create).toHaveBeenCalledTimes(1)
    expect(f.requestsRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ mediaKey: 'musicbrainz:release-group:old' }),
    )
  })

  it('reads no covers on repeat checks and only resolves covers for newly requested albums while advancing nextSearchAt [spec: music/followed-artist-quiet]', async () => {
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
    const albumCovers = vi.fn(async (albums: { key: string }[]) =>
      albums.map((album) => ({
        imageUrl: `https://cdn/${album.key}-xl.jpg`,
        thumbnailUrl: `https://cdn/${album.key}-500.jpg`,
      })),
    )
    const f = await fixture()
    const createdRequests: RequestRecord[] = []
    f.requestsRepo.listForRequester.mockImplementation(async () => createdRequests)
    f.requestsRepo.create.mockImplementation(async (input: { id: string; mediaKey: string }) => {
      const rec = request(input.mediaKey, { id: input.id })
      createdRequests.push(rec)
      return rec
    })
    const artworkDeps = {
      musicArtworkRepo,
      musicArtwork: { albumCovers, artistPhotos: vi.fn() } as never,
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['deezer'],
        batch: async () => [],
      } as never,
    }
    const deps = {
      ...f.deps,
      ...artworkDeps,
      musicProvider: withMusicArtwork(f.deps.musicProvider as unknown as MusicProvider, artworkDeps),
    } as unknown as Deps

    const follow = request(`musicbrainz:artist:${ARTIST}`, { follow: true, followScope: 'new' })

    // First check: resolves ONLY the newly wanted album cover ('new'), NOT the older album ('old'),
    // saves the resolved cover, and advances nextSearchAt by 24 h.
    const first = await fulfilFollowedArtist(deps, follow, NOW)
    expect(first).toHaveLength(1)
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toEqual([
      expect.objectContaining({ key: 'musicbrainz:release-group:new', title: 'New' }),
    ])
    expect(f.requestsRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaKey: 'musicbrainz:release-group:new',
        display: expect.objectContaining({ imageUrl: 'https://cdn/musicbrainz:release-group:new-500.jpg' }),
      }),
    )
    expect(f.requestsRepo.setFulfilment).toHaveBeenCalledWith(
      follow.id,
      expect.objectContaining({ lastSearchedAt: NOW, nextSearchAt: NOW + 24 * 60 * 60 * 1000 }),
      NOW,
    )

    // Second check 24 h later: 0 cover reads, and nextSearchAt advances another 24 h.
    albumCovers.mockClear()
    f.requestsRepo.setFulfilment.mockClear()
    const dayLater = NOW + 24 * 60 * 60 * 1000
    const second = await fulfilFollowedArtist(deps, follow, dayLater)
    expect(second).toEqual([])
    expect(albumCovers).not.toHaveBeenCalled()
    expect(f.requestsRepo.setFulfilment).toHaveBeenCalledWith(
      follow.id,
      expect.objectContaining({ lastSearchedAt: dayLater, nextSearchAt: dayLater + 24 * 60 * 60 * 1000 }),
      dayLater,
    )

    // Even for another follower whose check creates a request for the already-kept album: 0 cover reads.
    createdRequests.length = 0
    const otherFollow = request(`musicbrainz:artist:${ARTIST}`, {
      id: 'request-2',
      requestedByUserId: 'member-2',
      follow: true,
      followScope: 'new',
    })
    const third = await fulfilFollowedArtist(deps, otherFollow, dayLater)
    expect(third).toHaveLength(1)
    expect(albumCovers).not.toHaveBeenCalled()
  })
})
