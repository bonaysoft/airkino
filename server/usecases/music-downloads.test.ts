import { encryptConnectorCredentials, encryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import type { Deps } from '@server/usecases/deps'
import {
  type ConnectorRecord,
  type DownloadRecordRecord,
  type MusicDownloadKeyRecord,
  MusicResourceUnavailableError,
  type MusicTrackRecord,
} from '@server/usecases/ports'
import type { CreateDownloadInput } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  dispatchMusicDownloadRecord,
  resolveLocalMusicDownload,
  resolveMusicTrackDownload,
  submitMusicTrackDownload,
} from './music-downloads'

const secret = 'music-download-test-secret-at-least-32-characters'
const env = {
  connectorCredentialsSecret: secret,
  PUBLIC_APP_ORIGIN: 'https://airkino.test',
} as never as Env

function canonicalDownloadsRepo() {
  let stored: Record<string, unknown> | null = null
  return {
    get: async () => stored,
    create: async (record: Record<string, unknown>) => {
      stored = record
      return true
    },
    update: async (_userId: string, _id: string, _revision: string, patch: Record<string, unknown>) => {
      stored = { ...stored, ...patch }
      return stored
    },
  }
}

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

const queuedRecord: DownloadRecordRecord = {
  id: 'download-1',
  userId: 'user-1',
  resourceKind: 'music_track',
  resourceKey: track.mediaKey,
  laneKey: 'music:connector-1',
  generation: 1,
  downloaderId: 'downloader-1',
  config: { preferredQuality: 'exhigh', resolvedQuality: null, releaseId: 'release-1' },
  status: 'queued',
  attemptCount: 0,
  externalTaskId: null,
  firstAcceptedAt: null,
  lastAcceptedAt: null,
  manualRequestedAt: '2026-07-20T00:00:00.000Z',
  errorMessage: null,
  createdAt: '2026-07-20T00:00:00.000Z',
  updatedAt: '2026-07-20T00:00:00.000Z',
}

const downloader = {
  id: 'downloader-1',
  description: 'ZPan',
  kind: 'zpan' as const,
  config: { endpoint: 'https://zpan.test', credentials: {}, options: {} },
  enabled: true,
  healthStatus: 'online' as const,
  healthMessage: null,
  healthCheckedAt: null,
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
          dispatchIntervalSeconds: 10,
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
  it('creates an independent dispatch for each canonical music download', async () => {
    const records: DownloadRecordRecord[] = []
    const wake = vi.fn(async () => undefined)
    const resolve = vi.fn()
    const getLibraryTrack = vi.fn(async () => track)
    const deps = {
      musicCollectionsRepo: { getLibraryTrack },
      connectorsRepo: { findByKind: async () => connector },
      downloadersRepo: { getEnabled: async () => downloader },
      downloaderGateways: {
        zpan: { supportedSourceTypes: ['magnet', 'torrent_url', 'http'] },
      },
      downloadRecordsRepo: {
        listByResourceKeys: async () => records,
        create: async (record: DownloadRecordRecord) => {
          records.push(record)
          return true
        },
      },
      downloadDispatchQueue: { wake },
      musicConnectors: musicConnectors(resolve),
    } as never as Deps

    await expect(
      submitMusicTrackDownload(
        deps,
        'user-1',
        'track-1',
        {
          downloaderId: 'downloader-1',
          releaseId: 'release-1',
        },
        'download-1',
      ),
    ).resolves.toMatchObject({
      downloaderId: 'downloader-1',
      downloadRecordId: expect.any(String),
      status: 'queued',
    })

    await expect(
      submitMusicTrackDownload(
        deps,
        'user-1',
        'track-1',
        { downloaderId: 'downloader-1', releaseId: 'release-1' },
        'download-2',
      ),
    ).resolves.toMatchObject({ status: 'queued' })

    expect(records).toHaveLength(2)
    expect(records[0]).toMatchObject({
      resourceKind: 'music_track',
      resourceKey: 'netease:track:123',
      laneKey: 'music:connector-1',
      config: { preferredQuality: 'hires', downloadId: 'download-1' },
      status: 'queued',
      manualRequestedAt: expect.any(String),
    })
    expect(records[1].config.downloadId).toBe('download-2')
    expect(wake).toHaveBeenCalledTimes(2)
    expect(wake).toHaveBeenCalledWith('music:connector-1')
    expect(getLibraryTrack).toHaveBeenCalledWith('user-1', 'track-1', 'release-1')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('requires explicit force before an accepted track can be queued again', async () => {
    let record: DownloadRecordRecord = {
      ...queuedRecord,
      status: 'accepted' as const,
      firstAcceptedAt: '2026-07-20T01:00:00.000Z',
      lastAcceptedAt: '2026-07-20T01:00:00.000Z',
    }
    const update = vi.fn(async (_id: string, generation: number, patch: Partial<DownloadRecordRecord>) => {
      if (generation !== record.generation) return null
      record = { ...record, ...patch }
      return record
    })
    const wake = vi.fn(async () => undefined)
    const deps = {
      musicCollectionsRepo: { getLibraryTrack: async () => track },
      connectorsRepo: { findByKind: async () => connector },
      downloadersRepo: { getEnabled: async () => downloader },
      downloaderGateways: { zpan: { supportedSourceTypes: ['http'] } },
      downloadRecordsRepo: { listByResourceKeys: async () => [record], update },
      downloadDispatchQueue: { wake },
      musicConnectors: musicConnectors(vi.fn()),
    } as never as Deps

    await expect(
      submitMusicTrackDownload(deps, 'user-1', 'track-1', { downloaderId: 'downloader-1' }),
    ).rejects.toMatchObject({ status: 409 })
    expect(wake).not.toHaveBeenCalled()

    await expect(
      submitMusicTrackDownload(deps, 'user-1', 'track-1', { downloaderId: 'downloader-1', force: true }),
    ).resolves.toMatchObject({ status: 'queued' })
    expect(record).toMatchObject({ generation: 2, status: 'queued', attemptCount: 0 })
    expect(wake).toHaveBeenCalledWith('music:connector-1')
  })

  it('resolves availability in the consumer and defers the temporary source URL until download', async () => {
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=session-value'])
    const accesses: MusicDownloadKeyRecord[] = []
    const updates: Partial<DownloadRecordRecord>[] = []
    const submittedInputs: CreateDownloadInput[] = []
    const submit = vi.fn(async (_config: unknown, input: CreateDownloadInput) => {
      submittedInputs.push(input)
      return { externalTaskId: 'remote-task-1' }
    })
    const deps = {
      musicCollectionsRepo: {
        getTrackByMediaKey: async () => track,
        setTrackAvailabilities: async () => undefined,
      },
      connectorsRepo: { get: async () => ({ ...connector, credentialsEncrypted: encrypted }) },
      downloadersRepo: { getEnabled: async () => downloader },
      downloadRecordsRepo: {
        isWanted: async () => true,
        update: async (_id: string, _generation: number, patch: Partial<DownloadRecordRecord>) => {
          updates.push(patch)
          return { ...queuedRecord, ...patch }
        },
      },
      downloadsRepo: canonicalDownloadsRepo(),
      musicDownloadKeysRepo: {
        create: async (record: MusicDownloadKeyRecord) => accesses.push(record),
        revoke: async () => undefined,
      },
      downloaderGateways: {
        zpan: { supportedSourceTypes: ['magnet', 'torrent_url', 'http'], submit },
      },
      musicConnectors: musicConnectors(async () => ({
        url: 'https://m701.music.126.net/audio.mp3',
        headers: {},
        quality: 'exhigh',
        extension: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: 4096,
      })),
    } as never as Deps

    await dispatchMusicDownloadRecord(
      deps,
      env,
      { ...queuedRecord, status: 'resolving', attemptCount: 1 },
      connector.id,
    )

    expect(accesses[0]).toMatchObject({
      userId: 'user-1',
      connectorId: 'connector-1',
      trackId: 'track-1',
      downloaderId: 'downloader-1',
      quality: 'exhigh',
      resourceEncrypted: null,
    })
    expect(submit).toHaveBeenCalledOnce()
    const submitted = submittedInputs[0]
    expect(submitted).toMatchObject({
      sourceType: 'http',
      title: '01-03 Track Name.mp3',
      targetSubdirectory: 'Artist/Album (2024)',
      tags: [],
    })
    const url = new URL(submitted?.uri ?? '')
    expect(url.origin).toBe('https://airkino.test')
    expect(url.pathname).toBe('/api/music/tracks/track-1/content')
    expect(url.searchParams.get('key')).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(url.searchParams.has('apiVersion')).toBe(false)
    expect(updates.at(-1)).toMatchObject({ status: 'accepted', externalTaskId: 'remote-task-1' })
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

  it('waits between quality fallbacks before submitting', async () => {
    vi.useFakeTimers()
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=session-value'])
    const resolve = vi.fn(async (_credentials, input: { quality: string }) => {
      if (input.quality === 'exhigh') throw new MusicResourceUnavailableError('Quality unavailable.')
      return {
        url: 'https://m701.music.126.net/audio.mp3',
        headers: {},
        quality: 'standard' as const,
        extension: 'mp3',
        contentType: 'audio/mpeg',
        contentLength: 2048,
      }
    })
    const deps = {
      musicCollectionsRepo: {
        getTrackByMediaKey: async () => track,
        setTrackAvailabilities: async () => undefined,
      },
      connectorsRepo: { get: async () => ({ ...connector, credentialsEncrypted: encrypted }) },
      downloadersRepo: { getEnabled: async () => downloader },
      downloadRecordsRepo: {
        isWanted: async () => true,
        update: async (_id: string, _generation: number, patch: Partial<DownloadRecordRecord>) => ({
          ...queuedRecord,
          ...patch,
        }),
      },
      downloadsRepo: canonicalDownloadsRepo(),
      musicDownloadKeysRepo: { create: async () => undefined, revoke: async () => undefined },
      downloaderGateways: {
        zpan: {
          supportedSourceTypes: ['http'],
          submit: async () => ({ externalTaskId: null }),
        },
      },
      musicConnectors: musicConnectors(resolve),
    } as never as Deps

    const dispatched = dispatchMusicDownloadRecord(
      deps,
      env,
      { ...queuedRecord, status: 'resolving', attemptCount: 1 },
      connector.id,
    )
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(1_999)
    expect(resolve).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await dispatched
    expect(resolve).toHaveBeenNthCalledWith(1, ['MUSIC_U=session-value'], { trackId: '123', quality: 'exhigh' })
    expect(resolve).toHaveBeenNthCalledWith(2, ['MUSIC_U=session-value'], { trackId: '123', quality: 'standard' })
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
