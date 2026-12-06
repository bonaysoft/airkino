import type { Env } from '@server/env'
import { type DownloadRecord, type ImportedMusicTrack, startSongFromSources } from '@server/modules/acquisition'
import { MusicResourceUnavailableError, type MusicSourceRecord } from '@server/modules/acquisition/ports'
import { startSourceSongDownload } from '@server/modules/acquisition/usecases/music-downloads'
import type { SongInput } from '@server/modules/library'
import { MusicProviderError } from '@server/modules/metadata'
import type { RecordingCandidate } from '@server/modules/metadata/domain/music-match'
import { encryptConnectorCredentials } from '@server/modules/platform/domain/connector-credentials'
import type { Deps } from '@server/modules/subscriptions/usecases/deps'
import { DEFAULT_FULFILMENT_RULES } from '@shared/fulfilment-rules'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestRecord } from '../ports'
import type { FulfilmentRun, WantedSong } from './kinds/kind'
import { fillingSongBySong, fulfilAlbumFromSources, fulfilSongRequest } from './music-fulfilment'

vi.mock('@server/modules/metadata', async (original) => ({
  ...(await original<typeof import('@server/modules/metadata')>()),
  resolveMusicTargets: async () => ({ musicbrainz: { baseUrl: 'mb' } }),
}))
vi.mock('@server/modules/acquisition/usecases/music-downloads', async (original) => ({
  downloadableSong: (await original<typeof import('@server/modules/acquisition/usecases/music-downloads')>())
    .downloadableSong,
  startSourceSongDownload: vi.fn(async (_deps, _env, input: { track: { title: string }; idempotencyKey: string }) => ({
    id: `download-${input.idempotencyKey}`,
    idempotencyKey: input.idempotencyKey,
    spec: { title: `${input.track.title}.mp3` },
  })),
}))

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
    itemId: 'item-1',
    itemType: mediaKey.includes(':recording:') ? 'Audio' : 'MusicAlbum',
    kind: 'music',
    mediaKey,
    seasonNumber: null,
    bookFormat: null,
    status: 'approved',
    rejectionReason: null,
    downloadId: null,
    download: null,
    downloadOwnerId: null,
    display: { title: 'x', year: null, imageUrl: null },
    subscriptionId: null,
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
    /** Songs downloading for the request, by their source track's media key and the recording it was matched to. */
    coming?: Record<string, string>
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
  const downloads = Object.keys(options.coming ?? {}).map(
    (resourceKey) => ({ resourceKind: 'music_track', resourceKey, status: 'running' }) as DownloadRecord,
  )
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
    songsRepo: {
      record: vi.fn(async (inputs: SongInput[]) => inputs.map((input) => `track-${input.externalId}`)),
      setMatch: vi.fn(async () => undefined),
      get: vi.fn(async (id: string) => ({
        id,
        provider: 'netease',
        externalId: id.replace('track-', ''),
        mediaKey: `netease:track:${id.replace('track-', '')}`,
        title: 'Song',
        artists: [],
        album: null,
        coverUrl: null,
        durationMs: null,
        held: false,
        musicbrainz: { status: 'matched', recordingKey: null, albumKey: null },
      })),
      findByMediaKey: vi.fn(async (mediaKey: string) => {
        const coming = options.coming?.[mediaKey]
        if (coming) return { musicbrainz: { status: 'matched', albumKey: null, recordingKey: coming } }
        return options.known ? { musicbrainz: { status: 'matched', albumKey: null, ...options.known } } : null
      }),
    },
  } as unknown as Deps
  /** A run of fulfilment over the request for this work: what the generic flow hands a kind. */
  const run = (mediaKey: string, now: number, interval: number) => {
    const requested = request(mediaKey)
    return {
      deps,
      env,
      request: requested,
      rules: DEFAULT_FULFILMENT_RULES,
      now,
      interval,
      downloads: async () => downloads,
      note: vi.fn(async () => undefined),
      completeIfHeld: vi.fn(async () => (options.held ?? []).length === 2),
      startSong: (song: WantedSong, key: string) => startSongFromSources(deps, env, requested, song, key),
    } as unknown as FulfilmentRun & { note: ReturnType<typeof vi.fn>; completeIfHeld: ReturnType<typeof vi.fn> }
  }
  return { deps, run, searchSongs, open }
}

beforeEach(() => {
  vi.mocked(startSourceSongDownload).mockClear()
})

describe('song requests [spec: music/song-from-source]', () => {
  it('fetches the song from a music source, filed under its MusicBrainz album, and that download completes the request', async () => {
    const f = await fixture({
      search: async () => [neteaseSong('9', 'Paranoid Android (Live)'), neteaseSong('1', 'Paranoid Android')],
    })

    const run = f.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000)
    const outcome = await fulfilSongRequest(run)

    expect(outcome).toEqual({ kind: 'started', downloadIds: [`download-request:request-1:${NOW}`] })
    expect(f.searchSongs).toHaveBeenCalledWith('Paranoid Android Radiohead')
    expect(f.deps.songsRepo.record).toHaveBeenCalledWith([expect.objectContaining({ externalId: '1' })])
    expect(f.deps.songsRepo.setMatch).toHaveBeenCalledWith(
      'track-1',
      expect.objectContaining({
        recordingKey: `musicbrainz:recording:${REC}`,
        albumKey: `musicbrainz:release-group:${RG}`,
      }),
      expect.any(Number),
    )
    // The download fetches for the request.
    expect(vi.mocked(startSourceSongDownload).mock.calls[0]?.[2]).toMatchObject({ requestId: 'request-1' })
    expect(run.note).toHaveBeenCalledWith(expect.objectContaining({ nextSearchAt: null }))
  })

  it('searches the sources that are on in their order, and passes one that cannot serve the full song', async () => {
    vi.mocked(startSourceSongDownload).mockRejectedValueOnce(new MusicResourceUnavailableError('VIP only.'))
    const f = await fixture({
      sources: [
        { id: 's-second', platform: 'qq', priority: 2 },
        { id: 's-first', platform: 'netease', priority: 1 },
      ],
    })

    await fulfilSongRequest(f.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))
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
    expect(await fulfilSongRequest(f.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))).toEqual({
      kind: 'waiting',
      message: 'no-release',
    })
    expect(f.searchSongs).not.toHaveBeenCalled()

    // A source whose last check failed is still a source.
    const failing = await fixture({ sources: [{ id: 's-error', status: 'error' }] })
    await fulfilSongRequest(failing.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))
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
    await fulfilSongRequest(unreadable.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))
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
    await expect(fulfilSongRequest(malformed.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))).rejects.toThrow(
      'unsupported format',
    )
  })

  it('passes a source whose search fails and fetches the song from the next', async () => {
    const f = await fixture({
      sources: [
        { id: 's-first', platform: 'netease', priority: 1 },
        { id: 's-second', platform: 'qq', priority: 2 },
      ],
    })
    f.searchSongs.mockRejectedValueOnce(new Error('NetEase is down.'))

    const outcome = await fulfilSongRequest(f.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))

    expect(outcome).toEqual({ kind: 'started', downloadIds: [`download-request:request-1:${NOW}`] })
    const tried = vi.mocked(startSourceSongDownload).mock.calls.map(([, , input]) => input.source.source.id)
    expect(tried).toEqual(['s-second'])
  })

  it('waits when no source has the song, or no source is set up', async () => {
    const none = await fixture({ search: async () => [neteaseSong('5', 'Another Song')] })
    expect(await fulfilSongRequest(none.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))).toEqual({
      kind: 'waiting',
      message: 'no-release',
    })
    const unset = await fixture({ sources: [] })
    expect(await fulfilSongRequest(unset.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))).toEqual({
      kind: 'waiting',
      message: 'no-release',
    })
  })

  it('does not take a source song a playlist matched to another recording, nor change its match', async () => {
    const f = await fixture({ known: { recordingKey: 'musicbrainz:recording:someone-else' } })
    const outcome = await fulfilSongRequest(f.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000))
    expect(outcome).toEqual({ kind: 'waiting', message: 'no-release' })
    expect(f.deps.songsRepo.record).not.toHaveBeenCalled()
  })
})

describe('when MusicBrainz is busy [spec: music/song-from-source]', () => {
  it('asks once, and leaves the song for the next run as it stands when MusicBrainz cannot answer', async () => {
    const f = await fixture()
    const busy = new MusicProviderError('busy', 503, 'MUSICBRAINZ_REQUEST_FAILED')
    const recording = vi.mocked(f.deps.musicProvider.recording)
    recording.mockRejectedValue(busy)
    const run = f.run(`musicbrainz:recording:${REC}`, NOW, 3_600_000)
    expect(await fulfilSongRequest(run)).toEqual({ kind: 'skipped' })
    expect(recording).toHaveBeenCalledOnce()
    expect(run.note).toHaveBeenCalledWith({
      fulfilment: null,
      fulfilmentMessage: null,
      lastSearchedAt: NOW,
      nextSearchAt: NOW + 30 * 60 * 1000,
    })

    vi.mocked(f.deps.musicProvider.details).mockRejectedValue(busy)
    expect(await fulfilAlbumFromSources(f.run(`musicbrainz:release-group:${RG}`, NOW, 1))).toEqual({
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
      coming: { 'netease:track:1': `musicbrainz:recording:${REC}` },
    })

    const outcome = await fulfilAlbumFromSources(f.run(`musicbrainz:release-group:${RG}`, NOW, 1))

    expect(outcome).toEqual({ kind: 'started', downloadIds: [`download-request:request-1:song:${REC2}:${NOW}`] })
  })

  it('fills an album song by song once a song came from the sources or a release left songs out', () => {
    const download = (resourceKind: string, status: string) => ({ resourceKind, status }) as DownloadRecord
    expect(fillingSongBySong([])).toBe(false)
    expect(fillingSongBySong([download('release', 'running')])).toBe(false)
    expect(fillingSongBySong([download('music_track', 'failed')])).toBe(true)
    expect(fillingSongBySong([download('release', 'completed')])).toBe(true)
  })

  it('starts further along the album each run, so a song no source serves does not hold up the rest', async () => {
    const f = await fixture({
      search: async (query) => (query.startsWith('Airbag') ? [neteaseSong('2', 'Airbag', 284_000)] : []),
    })
    const step = 30 * 60 * 1000
    // Paranoid Android is served nowhere; Airbag is tried in this run as well, and first in the next.
    const first = await fulfilAlbumFromSources(f.run(`musicbrainz:release-group:${RG}`, 0, 1))
    expect(first).toEqual({ kind: 'started', downloadIds: [`download-request:request-1:song:${REC2}:0`] })
    vi.mocked(startSourceSongDownload).mockClear()
    f.searchSongs.mockClear()
    await fulfilAlbumFromSources(f.run(`musicbrainz:release-group:${RG}`, step, 1))
    expect(f.searchSongs.mock.calls[0]?.[0]).toBe('Airbag Radiohead')
  })

  it('completes the album once the library holds every song', async () => {
    const f = await fixture({ held: [REC, REC2] })
    const run = f.run(`musicbrainz:release-group:${RG}`, NOW, 1)
    expect(await fulfilAlbumFromSources(run)).toEqual({ kind: 'skipped' })
    expect(run.completeIfHeld).toHaveBeenCalledOnce()
    expect(startSourceSongDownload).not.toHaveBeenCalled()
  })
})
