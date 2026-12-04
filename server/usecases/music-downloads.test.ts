import { encryptConnectorCredentials, encryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import type { Deps } from '@server/usecases/deps'
import {
  type ConnectorRecord,
  type DownloadRecord,
  type MusicDownloadKeyRecord,
  MusicResourceUnavailableError,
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

const connector: ConnectorRecord = {
  id: 'connector-1',
  userId: 'user-1',
  kind: 'netease',
  externalAccountId: '42',
  displayName: 'Music Fan',
  avatarUrl: null,
  settings: {},
  credentialsEncrypted: 'encrypted-credentials',
  status: 'connected',
  enabled: true,
  lastSyncedAt: null,
  lastError: null,
  lastResult: null,
  createdAt: '2026-07-20T00:00:00.000Z',
  updatedAt: '2026-07-20T00:00:00.000Z',
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function musicConnectors(resolve: (...args: never[]) => unknown) {
  return new Map([
    [
      'netease',
      {
        definition: {
          kind: 'netease',
          authModes: ['qr', 'sms'],
          capabilities: ['music.playlists.read', 'music.tracks.download'],
        },
        auth: {},
        open: (credentials: unknown) => ({
          resolve: (input: unknown) => resolve(credentials as never, input as never),
        }),
      },
    ],
  ])
}

describe('music downloads', () => {
  it('downloads a connector song for a request from Airkino with a one-day key, at its best quality [spec: music/song-from-connector]', async () => {
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=session-value'])
    const keys: MusicDownloadKeyRecord[] = []
    const created: DownloadRecord[] = []
    const resolve = vi.fn(async (_credentials: never, input: { quality: string }) => {
      if (input.quality === 'hires' || input.quality === 'lossless')
        throw new MusicResourceUnavailableError('VIP only.')
      return { url: 'https://m701.music.126.net/a.mp3', headers: {}, quality: input.quality, extension: 'mp3' }
    })
    const deps = {
      musicCollectionsRepo: { setTrackAvailabilities: async () => undefined },
      downloadsRepo: {
        findByIdempotency: async () => null,
        create: async (record: DownloadRecord) => created.push(record) > 0,
      },
      storagesRepo: { getDefault: async () => ({ id: 'storage-1' }) },
      musicDownloadKeysRepo: { create: async (record: MusicDownloadKeyRecord) => keys.push(record) },
      musicConnectors: musicConnectors(resolve as never),
    } as never as Deps

    const download = await startSourceSongDownload(deps, { ...env, settings: { downloaderOrder: [] } } as never, {
      userId: 'requester-1',
      connector: { ...connector, credentialsEncrypted: encrypted },
      track,
      idempotencyKey: 'request:r1:1',
    })

    expect(keys[0]).toMatchObject({ connectorId: 'connector-1', trackId: 'track-1', quality: 'exhigh' })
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

  it('records a song no quality serves, and returns the download a racing run created [spec: music/song-from-connector]', async () => {
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=session-value'])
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
      musicConnectors: musicConnectors(async () => ({
        url: 'https://m701.music.126.net/a.mp3',
        headers: {},
        quality: 'exhigh',
        extension: 'mp3',
      })),
    } as never as Deps
    const input = {
      userId: 'requester-1',
      connector: { ...connector, credentialsEncrypted: encrypted },
      track,
      idempotencyKey: 'request:r1:1',
    }
    const runEnv = { ...env, settings: { downloaderOrder: [] } } as never
    expect(await startSourceSongDownload(deps, runEnv, input)).toBe(raced)

    deps.musicConnectors = musicConnectors(async () => {
      throw new MusicResourceUnavailableError('VIP only.')
    }) as unknown as Deps['musicConnectors']
    lookups = 0
    await expect(startSourceSongDownload(deps, runEnv, input)).rejects.toBeInstanceOf(MusicResourceUnavailableError)
    expect(availability).toHaveBeenCalled()
  })

  it('moves a queued song download to a downloader that is free [spec: music/song-from-connector]', async () => {
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=session-value'])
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
      musicConnectors: musicConnectors(async () => ({
        url: 'https://m701.music.126.net/a.mp3',
        headers: {},
        quality: 'exhigh',
        extension: 'mp3',
      })),
    } as never as Deps
    const moved = await startSourceSongDownload(deps, { ...env, settings: { downloaderOrder: [] } } as never, {
      userId: 'requester-1',
      connector: { ...connector, credentialsEncrypted: encrypted },
      track,
      idempotencyKey: 'request:r1:2',
    })
    expect(moved).toEqual({ id: 'moved' })
  })

  it('rejects unsupported local providers and disconnected connectors before resolving audio', async () => {
    const deps = {
      musicCollectionsRepo: { getTrackByMediaKey: async () => track, getLibraryTrack: async () => track },
      musicConnectors: new Map(),
      connectorsRepo: { findByKind: async () => null },
    } as unknown as Deps
    await expect(resolveLocalMusicDownload(deps, env, 'user-1', track.mediaKey)).rejects.toMatchObject({ status: 400 })
    deps.musicConnectors = musicConnectors(vi.fn()) as unknown as Deps['musicConnectors']
    await expect(resolveLocalMusicDownload(deps, env, 'user-1', track.mediaKey)).rejects.toMatchObject({ status: 409 })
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
      connectorsRepo: { findByKind: async () => ({ ...connector, credentialsEncrypted: encrypted }) },
      musicConnectors: musicConnectors(async () => {
        throw new Error('Provider unavailable')
      }),
    } as unknown as Deps
    await expect(resolveLocalMusicDownload(deps, env, 'user-1', track.mediaKey)).rejects.toMatchObject({ status: 502 })
    expect(availability).toHaveBeenCalledWith('user-1', connector.id, [
      expect.objectContaining({ trackId: track.id, status: 'unknown', reason: 'provider_error' }),
    ])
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
      connectorId: 'connector-1',
      trackId: 'track-1',
      downloaderId: 'downloader-1',
      quality: 'exhigh',
      resourceEncrypted: await encryptConnectorPayload(secret, resource),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString(),
    }
    const getConnector = vi.fn()
    const resolve = vi.fn()
    const deps = {
      musicDownloadKeysRepo: { getByHash: async () => access },
      musicCollectionsRepo: { getTrack: async () => track },
      connectorsRepo: { get: getConnector },
      musicConnectors: musicConnectors(resolve),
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
    expect(getConnector).not.toHaveBeenCalled()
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
          connectorId: 'connector-1',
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
