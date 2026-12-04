import { encryptConnectorCredentials, encryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import type { Deps } from '@server/usecases/deps'
import {
  type DownloadRecord,
  type MusicDownloadKeyRecord,
  MusicResourceUnavailableError,
  type MusicSourceRecord,
  type MusicTrackRecord,
} from '@server/usecases/ports'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startDownloadTask } from './agent-dispatch'
import { rerouteQueuedDownloads } from './download-routing'
import { resolveLocalMusicDownload, resolveMusicTrackDownload, startSourceSongDownload } from './music-downloads'

vi.mock('./agent-dispatch', () => ({ startDownloadTask: vi.fn(async (_deps, _env, record) => record) }))
vi.mock('./download-routing', () => ({
  pickAutomaticDownloader: vi.fn(async () => ({ id: 'downloader-1', kind: 'airkino_agent' })),
  rerouteQueuedDownloads: vi.fn(async () => []),
}))

const secret = 'music-download-test-secret-at-least-32-characters'
const env = {
  connectorCredentialsSecret: secret,
  PUBLIC_APP_ORIGIN: 'https://airkino.test',
} as never as Env

const track: MusicTrackRecord = {
  id: 'track-1',
  provider: 'netease',
  externalId: '123',
  mediaKey: 'netease:track:123',
  title: 'Track Name',
  artists: ['Artist'],
  release: {
    id: 'release-1',
    provider: 'netease',
    externalId: 'album-1',
    title: 'Album',
    artists: ['Artist'],
    releaseDate: '2024-03-02',
    releaseType: 'album',
    providerReleaseType: '专辑',
    coverUrl: null,
    discNumber: 1,
    trackNumber: 3,
  },
  coverUrl: null,
  durationMs: 180_000,
  isrcs: [],
  musicbrainz: {
    status: 'matched',
    recordingKey: 'musicbrainz:recording:r-1',
    albumKey: 'musicbrainz:release-group:rg-1',
  },
}

const musicSource: MusicSourceRecord = {
  id: 'source-1',
  platform: 'netease',
  externalAccountId: '42',
  displayName: 'Instance account',
  avatarUrl: null,
  credentialsEncrypted: 'encrypted-credentials',
  status: 'connected',
  enabled: true,
  priority: 1,
  healthMessage: null,
  healthCheckedAt: null,
  createdAt: 0,
  updatedAt: 0,
}

/** The NetEase source, open with its account, as fulfilment hands it over. */
function openSource(resolve: (...args: never[]) => unknown) {
  const platform = musicPlatforms(resolve).get('netease') as never as { open(credentials: unknown): never }
  return {
    source: musicSource,
    platform: platform as never,
    session: platform.open(['MUSIC_U=instance-account']),
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function musicPlatforms(resolve: (...args: never[]) => unknown) {
  return new Map([
    [
      'netease',
      {
        id: 'netease',
        capabilities: ['profiles', 'download'],
        accountAuth: { modes: ['qr', 'sms'] },
        open: (credentials: unknown) => ({
          resolve: (input: unknown) => resolve(credentials as never, input as never),
        }),
      },
    ],
  ])
}

describe('music downloads', () => {
  it('downloads a source song for a request from Airkino with a one-day key, at its best quality [spec: music/song-from-source]', async () => {
    const keys: MusicDownloadKeyRecord[] = []
    const created: DownloadRecord[] = []
    const resolve = vi.fn(async (_credentials: never, input: { quality: string }) => {
      if (input.quality === 'hires' || input.quality === 'lossless')
        throw new MusicResourceUnavailableError('VIP only.')
      return { url: 'https://m701.music.126.net/a.mp3', headers: {}, quality: input.quality, extension: 'mp3' }
    })
    const availability = vi.fn(async () => undefined)
    const deps = {
      musicCollectionsRepo: { setTrackAvailabilities: availability },
      downloadsRepo: {
        findByIdempotency: async () => null,
        create: async (record: DownloadRecord) => created.push(record) > 0,
      },
      storagesRepo: { getDefault: async () => ({ id: 'storage-1' }) },
      musicDownloadKeysRepo: { create: async (record: MusicDownloadKeyRecord) => keys.push(record) },
      musicPlatforms: musicPlatforms(resolve as never),
    } as never as Deps

    const download = await startSourceSongDownload(deps, { ...env, settings: { downloaderOrder: [] } } as never, {
      userId: 'requester-1',
      source: openSource(resolve as never),
      track,
      idempotencyKey: 'request:r1:1',
    })

    // Fetched with the source's account, and the key fetches through the source.
    expect(
      resolve.mock.calls.every(([credentials]) => (credentials as string[])[0] === 'MUSIC_U=instance-account'),
    ).toBe(true)
    expect(keys[0]).toMatchObject({
      userId: 'requester-1',
      musicSourceId: 'source-1',
      trackId: 'track-1',
      quality: 'exhigh',
    })
    expect(availability).toHaveBeenLastCalledWith('source-1', [expect.objectContaining({ status: 'available' })])
    expect(download).toMatchObject({
      userId: 'requester-1',
      idempotencyKey: 'request:r1:1',
      resourceKind: 'music_track',
      resourceKey: track.mediaKey,
      downloaderId: 'downloader-1',
      storageId: 'storage-1',
      spec: { sourceType: 'http', category: 'airkino:music', title: '01-03 Track Name.mp3' },
    })
    const url = new URL(download.spec.uri)
    expect(url.pathname).toBe('/api/music/tracks/track-1/content')
    expect(url.searchParams.get('key')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(startDownloadTask).toHaveBeenCalledOnce()
  })

  it('records a song no quality serves, and returns the download a racing run created [spec: music/song-from-source]', async () => {
    const availability = vi.fn(async () => undefined)
    const raced = { id: 'raced' } as DownloadRecord
    let lookups = 0
    const deps = {
      musicCollectionsRepo: { setTrackAvailabilities: availability },
      downloadsRepo: {
        findByIdempotency: async () => (lookups++ === 0 ? null : raced),
        create: async () => false,
      },
      storagesRepo: { getDefault: async () => ({ id: 'storage-1' }) },
      musicDownloadKeysRepo: { create: async () => undefined },
      musicSourcesRepo: { update: vi.fn(async () => null) },
    } as never as Deps
    const input = {
      userId: 'requester-1',
      source: openSource(async () => ({
        url: 'https://m701.music.126.net/a.mp3',
        headers: {},
        quality: 'exhigh',
        extension: 'mp3',
      })),
      track,
      idempotencyKey: 'request:r1:1',
    }
    const runEnv = { ...env, settings: { downloaderOrder: [] } } as never
    expect(await startSourceSongDownload(deps, runEnv, input)).toBe(raced)

    lookups = 0
    const unserved = {
      ...input,
      source: openSource(async () => {
        throw new MusicResourceUnavailableError('VIP only.')
      }),
    }
    await expect(startSourceSongDownload(deps, runEnv, unserved)).rejects.toBeInstanceOf(MusicResourceUnavailableError)
    expect(availability).toHaveBeenLastCalledWith('source-1', [expect.objectContaining({ status: 'unavailable' })])

    // The service says the account is signed out: the source waits for the administrator.
    lookups = 0
    const signedOut = {
      ...input,
      source: openSource(async () => {
        throw new MusicResourceUnavailableError('Sign in again.', {
          status: 'unknown',
          reason: 'authentication_required',
          providerCode: '401',
          providerDetails: {},
        })
      }),
    }
    await expect(startSourceSongDownload(deps, runEnv, signedOut)).rejects.toBeInstanceOf(MusicResourceUnavailableError)
    expect(deps.musicSourcesRepo.update).toHaveBeenCalledWith(
      'source-1',
      expect.objectContaining({ status: 'reauth_required' }),
      expect.any(Number),
    )
  })

  it('moves a queued song download to a downloader that is free [spec: music/song-from-source]', async () => {
    vi.mocked(startDownloadTask).mockImplementationOnce(async (_deps, _env, record) => ({
      ...record,
      status: 'queued',
    }))
    vi.mocked(rerouteQueuedDownloads).mockResolvedValueOnce([{ id: 'moved' } as DownloadRecord])
    const deps = {
      musicCollectionsRepo: { setTrackAvailabilities: async () => undefined },
      downloadsRepo: { findByIdempotency: async () => null, create: async () => true },
      storagesRepo: { getDefault: async () => ({ id: 'storage-1' }) },
      musicDownloadKeysRepo: { create: async () => undefined },
    } as never as Deps
    const moved = await startSourceSongDownload(deps, { ...env, settings: { downloaderOrder: [] } } as never, {
      userId: 'requester-1',
      source: openSource(async () => ({
        url: 'https://m701.music.126.net/a.mp3',
        headers: {},
        quality: 'exhigh',
        extension: 'mp3',
      })),
      track,
      idempotencyKey: 'request:r1:2',
    })
    expect(moved).toEqual({ id: 'moved' })
  })

  it('rejects unsupported local providers before resolving audio', async () => {
    const deps = {
      musicCollectionsRepo: { getTrackByMediaKey: async () => track, getLibraryTrack: async () => track },
      musicPlatforms: new Map(),
    } as unknown as Deps
    await expect(resolveLocalMusicDownload(deps, env, 'user-1', track.mediaKey)).rejects.toMatchObject({ status: 400 })
  })

  it('fetches a playlist song through the music source of its service, never the member sign-in [spec: music/playlist-song-download-source]', async () => {
    const availability = vi.fn(async () => undefined)
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=instance-account'])
    const resolve = vi.fn(async (_credentials: never, input: { quality: string }) => ({
      url: 'https://m701.music.126.net/a.flac',
      headers: {},
      quality: input.quality,
      extension: 'flac',
    }))
    const findByKind = vi.fn()
    const deps = {
      musicCollectionsRepo: {
        getTrackByMediaKey: async () => track,
        getLibraryTrack: async () => track,
        setTrackAvailabilities: availability,
      },
      connectorsRepo: { findByKind },
      musicSourcesRepo: { findByPlatform: async () => ({ ...musicSource, credentialsEncrypted: encrypted }) },
      musicPlatforms: musicPlatforms(resolve as never),
    } as unknown as Deps

    const result = await resolveLocalMusicDownload(deps, env, 'user-1', track.mediaKey)

    expect(result.filename).toBe('01-03 Track Name.flac')
    expect(resolve).toHaveBeenCalledWith(['MUSIC_U=instance-account'], { trackId: '123', quality: 'hires' })
    expect(findByKind).not.toHaveBeenCalled()
    expect(availability).toHaveBeenCalledWith('source-1', [expect.objectContaining({ status: 'available' })])
  })

  it('tells the member the administrator has not set up a music source [spec: music/playlist-song-download-source]', async () => {
    const base = {
      musicCollectionsRepo: { getTrackByMediaKey: async () => track, getLibraryTrack: async () => track },
      musicPlatforms: musicPlatforms(vi.fn()),
    }
    for (const source of [null, { ...musicSource, enabled: false }, { ...musicSource, status: 'reauth_required' }]) {
      const deps = { ...base, musicSourcesRepo: { findByPlatform: async () => source } } as unknown as Deps
      await expect(resolveLocalMusicDownload(deps, env, 'user-1', track.mediaKey)).rejects.toMatchObject({
        status: 409,
        problemType: 'music-source-not-configured',
      })
    }
  })

  it('records local source failures instead of returning a successful handoff', async () => {
    const availability = vi.fn(async () => undefined)
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=session-value'])
    const deps = {
      musicCollectionsRepo: {
        getTrackByMediaKey: async () => track,
        getLibraryTrack: async () => track,
        setTrackAvailabilities: availability,
      },
      musicSourcesRepo: { findByPlatform: async () => ({ ...musicSource, credentialsEncrypted: encrypted }) },
      musicPlatforms: musicPlatforms(async () => {
        throw new Error('Provider unavailable')
      }),
    } as unknown as Deps
    await expect(resolveLocalMusicDownload(deps, env, 'user-1', track.mediaKey)).rejects.toMatchObject({ status: 502 })
    expect(availability).toHaveBeenCalledWith('source-1', [
      expect.objectContaining({ trackId: track.id, status: 'unknown', reason: 'provider_error' }),
    ])
  })

  it('fetches a download key through the music source it names, and refuses one with none', async () => {
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=instance-account'])
    const access: MusicDownloadKeyRecord = {
      id: 'key-1',
      keyHash: 'stored-hash',
      userId: 'user-1',
      musicSourceId: 'source-1',
      trackId: 'track-1',
      downloaderId: 'downloader-1',
      quality: 'exhigh',
      resourceEncrypted: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    }
    const resolve = vi.fn(async () => ({
      url: 'https://m701.music.126.net/a.mp3',
      headers: {},
      quality: 'exhigh',
      extension: 'mp3',
    }))
    const deps = {
      musicDownloadKeysRepo: { getByHash: async () => access },
      musicCollectionsRepo: { getTrack: async () => track, setTrackAvailabilities: async () => undefined },
      musicSourcesRepo: { get: async () => ({ ...musicSource, credentialsEncrypted: encrypted }) },
      musicPlatforms: musicPlatforms(resolve as never),
    } as never as Deps

    await expect(resolveMusicTrackDownload(deps, env, 'track-1', 'key')).resolves.toMatchObject({
      filename: '01-03 Track Name.mp3',
    })
    expect(resolve).toHaveBeenCalledWith(['MUSIC_U=instance-account'], { trackId: '123', quality: 'exhigh' })

    access.musicSourceId = null
    await expect(resolveMusicTrackDownload(deps, env, 'track-1', 'key')).rejects.toMatchObject({ status: 409 })
  })

  it('serves a stored resolved source without calling Netease again', async () => {
    const resource = {
      url: 'https://m701.music.126.net/audio.mp3',
      headers: { Referer: 'https://music.163.com/' },
      quality: 'exhigh' as const,
      extension: 'mp3',
      contentType: 'audio/mpeg',
      contentLength: 4096,
    }
    const access: MusicDownloadKeyRecord = {
      id: 'key-1',
      keyHash: 'stored-hash',
      userId: 'user-1',
      musicSourceId: 'source-1',
      trackId: 'track-1',
      downloaderId: 'downloader-1',
      quality: 'exhigh',
      resourceEncrypted: await encryptConnectorPayload(secret, resource),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    }
    const getSource = vi.fn()
    const resolve = vi.fn()
    const deps = {
      musicDownloadKeysRepo: { getByHash: async () => access },
      musicCollectionsRepo: { getTrack: async () => track },
      musicSourcesRepo: { get: getSource },
      musicPlatforms: musicPlatforms(resolve),
    } as never as Deps

    await expect(resolveMusicTrackDownload(deps, env, 'track-1', 'temporary-key')).resolves.toEqual({
      resource,
      filename: '01-03 Track Name.mp3',
      tags: {
        title: 'Track Name',
        artists: ['Artist'],
        album: 'Album',
        albumArtists: ['Artist'],
        trackNumber: 3,
        discNumber: 1,
        releaseDate: '2024-03-02',
        compilation: false,
        coverUrl: null,
      },
    })
    expect(getSource).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('rejects an expired key before reading the track', async () => {
    const getTrack = vi.fn()
    const deps = {
      musicDownloadKeysRepo: {
        getByHash: async () => ({
          id: 'key-1',
          keyHash: 'stored-hash',
          userId: 'user-1',
          musicSourceId: 'source-1',
          trackId: 'track-1',
          downloaderId: 'downloader-1',
          quality: 'exhigh',
          expiresAt: new Date(Date.now() - 1_000).toISOString(),
          revokedAt: null,
          createdAt: new Date().toISOString(),
        }),
      },
      musicCollectionsRepo: { getTrack },
    } as never as Deps

    await expect(resolveMusicTrackDownload(deps, env, 'track-1', 'expired-key')).rejects.toMatchObject({
      message: 'Music download key has expired.',
      status: 410,
    })
    expect(getTrack).not.toHaveBeenCalled()
  })
})
