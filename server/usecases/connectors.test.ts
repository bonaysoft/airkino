import { encryptConnectorCredentials } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import { MetadataBusyError } from '@server/kernel/errors'
import { createMemoryUserSettings, hashSecret } from '@server/modules/identity'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { MediaSearchItem, MusicCollectionSummary } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  deleteConnector,
  enqueueConnectorSync,
  getConnectorPlaylistSelection,
  getConnectorSyncJob,
  processConnectorSyncJob,
  recoverQueuedConnectorSyncJobs,
  saveConnectorPlaylistSelection,
  syncConnector,
  syncEnabledConnectors,
  updateConnector,
} from './connectors'
import type { Deps } from './deps'
import type {
  ConnectorRecord,
  ConnectorSyncJobRecord,
  ImportedLibraryEntry,
  ImportRefCache,
  ImportRefResolution,
  LibraryRecord,
  MusicTrackRecord,
} from './ports'

const connectorRecord: ConnectorRecord = {
  id: 'connector-1',
  userId: 'user-1',
  kind: 'douban',
  externalAccountId: 'profile-1',
  displayName: 'profile-1',
  avatarUrl: null,
  settings: {},
  credentialsEncrypted: null,
  status: 'connected',
  enabled: true,
  lastSyncedAt: null,
  lastError: null,
  lastResult: null,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('applies connector mutations against the latest record', async () => {
  const updateState = vi.fn(async () => ({ ...connectorRecord, enabled: false }))
  const remove = vi.fn(async () => true)
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    connectorsRepo: {
      get: async () => ({ ...connectorRecord, updatedAt: 'revision-current' }),
      updateState,
      delete: remove,
    },
    musicPlatforms: new Map(),
  } as never as Deps

  await expect(updateConnector(deps, 'user-1', 'connector-1', { enabled: false })).resolves.toMatchObject({
    enabled: false,
  })
  await expect(deleteConnector(deps, 'user-1', 'connector-1')).resolves.toBe(true)
  expect(updateState).toHaveBeenCalledWith('user-1', 'connector-1', { enabled: false }, 'revision-current')
  expect(remove).toHaveBeenCalledWith('user-1', 'connector-1', 'revision-current')
})

function neteasePlatform(
  input: { auth?: Record<string, unknown>; session?: Record<string, unknown>; opened?: unknown[] } = {},
) {
  return {
    id: 'netease',
    capabilities: ['profiles', 'download'],
    accountAuth: { modes: ['qr', 'sms'], ...input.auth },
    open: (credentials: unknown) => {
      input.opened?.push(credentials)
      return input.session ?? {}
    },
  }
}

function musicTrackRecord(id: string, externalId: string): MusicTrackRecord {
  return {
    id,
    provider: 'netease',
    externalId,
    mediaKey: `netease:track:${externalId}`,
    title: externalId,
    artists: ['Artist'],
    release: null,
    coverUrl: null,
    durationMs: null,
    isrcs: [],
    musicbrainz: { status: 'pending', recordingKey: null, albumKey: null },
  }
}

function mediaItem(id: number, title: string): MediaSearchItem {
  return {
    id,
    kind: 'movie',
    title,
    originalTitle: title,
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear: '2020',
    rating: 8,
    genres: [],
  }
}

interface SyncFixture {
  deps: Deps
  inserted: LibraryRecord[]
  synced: Array<{ id: string; result: unknown; error: string | null }>
  search: ReturnType<typeof vi.fn<Deps['mediaProvider']['search']>>
}

function createSyncDeps(
  entries: ImportedLibraryEntry[],
  searchResults: Record<string, MediaSearchItem[]>,
  fetchEntries?: () => Promise<ImportedLibraryEntry[]>,
): SyncFixture {
  const inserted: LibraryRecord[] = []
  const synced: SyncFixture['synced'] = []
  const search = vi.fn<Deps['mediaProvider']['search']>(async (_source, query) => searchResults[query] ?? [])
  const cache = new Map<string, ImportRefResolution>()
  const importRefCache: ImportRefCache = {
    get: async (refs) =>
      new Map(
        refs.flatMap((ref) => {
          const resolution = cache.get(ref)
          return resolution ? [[ref, resolution]] : []
        }),
      ),
    put: async (items, resolvedAt) => {
      const saved = new Map<string, ImportRefResolution>()
      for (const { ref, mediaKey } of items) {
        const resolution = cache.get(ref)
        const next = resolution?.mediaKey ? resolution : { mediaKey, resolvedAt }
        cache.set(ref, next)
        saved.set(ref, next)
      }
      return saved
    },
  }
  const deps = {
    userSettings: createMemoryUserSettings(),
    connectorsRepo: {
      get: async () => connectorRecord,
      markSynced: async (id: string, result: unknown, error: string | null) => {
        synced.push({ id, result, error })
      },
    },
    libraryImporters: {
      douban: { fetchEntries: fetchEntries ?? (async () => entries) },
    },
    importItemsRepo: memoryImportItems(),
    importRefCache,
    siteSettings: createMemorySiteSettings(),
    mediaSourcesRepo: {
      findEnabled: async () => ({
        id: 'media-source-1',
        description: null,
        kind: 'tmdb',
        credentials: { apiKey: 'test-key' },
        options: {},
        enabled: true,
        healthStatus: 'online',
        healthMessage: null,
        healthCheckedAt: null,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      }),
    },
    mediaProvider: { search },
    libraryRepo: {
      get: async () => null,
      insert: async (record: LibraryRecord) => inserted.push(record),
    },
    playStateRepo: { listTitleItemIds: async () => [] },
  }
  return { deps: deps as never as Deps, inserted, synced, search }
}

const env = {} as Env

/** Import items kept in memory, as the D1 repo keeps them per source. */
function memoryImportItems() {
  const items = new Map<string, Map<string, { status: 'saved' | 'watched'; requestState: string | null }>>()
  const of = (source: object) => {
    const key = JSON.stringify(source)
    if (!items.has(key)) items.set(key, new Map())
    return items.get(key) as Map<string, { status: 'saved' | 'watched'; requestState: string | null }>
  }
  return {
    list: async (source: object) => new Map(of(source)),
    upsert: async (
      source: object,
      writes: Array<{ mediaKey: string; status: 'saved' | 'watched'; requestState: string | null }>,
    ) => {
      for (const write of writes)
        of(source).set(write.mediaKey, { status: write.status, requestState: write.requestState })
    },
    removeMissing: async (source: object, keep: readonly string[]) => {
      for (const key of of(source).keys()) if (!keep.includes(key)) of(source).delete(key)
    },
  }
}

describe('syncConnector', () => {
  it('reuses Douban matches on an unchanged sync [spec: imports/douban-match-once]', async () => {
    const { deps, inserted, search } = createSyncDeps(
      [{ sourceId: 'd1', status: 'wish', title: 'Saved Movie', aliases: [], year: '2020', markedAt: null }],
      { 'Saved Movie': [mediaItem(11, 'Saved Movie')] },
    )
    const sync = () => syncConnector(deps, env, 'user-1', 'connector-1')
    await expect(sync()).resolves.toMatchObject({ imported: 1, saved: 1 })
    const library = [...inserted]
    search.mockClear()

    await expect(sync()).resolves.toMatchObject({ imported: 0, saved: 0, watched: 0, unmatched: 0 })
    expect(search).not.toHaveBeenCalled()
    expect(inserted).toEqual(library)
  })

  it('looks up only new Douban subject IDs [spec: imports/douban-new-entries]', async () => {
    const entries: ImportedLibraryEntry[] = [
      { sourceId: 'd1', status: 'wish', title: 'Saved Movie', aliases: [], year: '2020', markedAt: null },
    ]
    const { deps, inserted, search } = createSyncDeps(entries, {
      'Saved Movie': [mediaItem(11, 'Saved Movie')],
      'New Movie': [mediaItem(22, 'New Movie')],
    })
    const sync = () => syncConnector(deps, env, 'user-1', 'connector-1')
    await sync()
    search.mockClear()
    entries[0] = { ...entries[0], title: 'Renamed Movie', status: 'collect' }
    entries.push({ sourceId: 'd2', status: 'wish', title: 'New Movie', aliases: [], year: '2020', markedAt: null })

    await expect(sync()).resolves.toMatchObject({ imported: 1, saved: 1, watched: 1, unmatched: 0 })
    expect(search.mock.calls.map(([, query]) => query)).toEqual(['New Movie'])
    expect(inserted.map((record) => record.mediaKey)).toEqual(['tmdb:movie:11', 'tmdb:movie:11', 'tmdb:movie:22'])
  })

  it('imports Douban wish and collect entries through the connector abstraction', async () => {
    const entries: ImportedLibraryEntry[] = [
      { sourceId: 'd1', status: 'wish', title: 'Saved Movie', aliases: [], year: '2020', markedAt: null },
      {
        sourceId: 'd2',
        status: 'collect',
        title: 'Watched Movie',
        aliases: [],
        year: '2020',
        markedAt: '2026-05-01T00:00:00.000Z',
      },
      { sourceId: 'd3', status: 'wish', title: 'Unknown Movie', aliases: [], year: null, markedAt: null },
    ]
    const { deps, inserted, synced } = createSyncDeps(entries, {
      'Saved Movie': [mediaItem(11, 'Saved Movie')],
      'Watched Movie': [mediaItem(22, 'Watched Movie')],
    })

    const result = await syncConnector(deps, env, 'user-1', 'connector-1')

    expect(result).toEqual({
      capability: 'library.import',
      scanned: 3,
      imported: 2,
      saved: 1,
      watched: 1,
      unmatched: 1,
      requested: 0,
    })
    expect(synced).toEqual([{ id: 'connector-1', result, error: null }])
    expect(inserted.find((record) => record.tmdbId === 11)).toMatchObject({
      mediaKey: 'tmdb:movie:11',
      kind: 'movie',
      watchedAt: null,
    })
    expect(inserted.find((record) => record.tmdbId === 22)).toMatchObject({
      mediaKey: 'tmdb:movie:22',
      savedAt: '2026-05-01T00:00:00.000Z',
      watchedAt: '2026-05-01T00:00:00.000Z',
    })
  })

  it('rejects low-confidence matches', async () => {
    const entries: ImportedLibraryEntry[] = [
      { sourceId: 'd1', status: 'wish', title: 'Specific Title', aliases: [], year: '2020', markedAt: null },
    ]
    const { deps, inserted } = createSyncDeps(entries, {
      'Specific Title': [mediaItem(33, 'Entirely Different Film')],
    })

    const result = await syncConnector(deps, env, 'user-1', 'connector-1')

    expect(result).toMatchObject({ imported: 0, unmatched: 1 })
    expect(inserted).toEqual([])
  })

  it('leaves a shared Douban subject pending while another sync owns its match lease', async () => {
    const { deps, search } = createSyncDeps(
      [{ sourceId: 'd1', status: 'wish', title: 'Film', aliases: [], year: '2020', markedAt: null }],
      { Film: [mediaItem(22, 'Film')] },
    )
    deps.dispatchLanesRepo = {
      acquire: vi.fn(async (key: string, leaseOwner: string, updatedAt: string, leaseExpiresAt: string) => ({
        acquired: false,
        lane: { key, leaseOwner, updatedAt, leaseExpiresAt, nextAllowedAt: null },
      })),
      release: vi.fn(),
    }
    await expect(syncConnector(deps, env, 'user-1', 'connector-1')).resolves.toMatchObject({ imported: 0 })
    expect(search).not.toHaveBeenCalled()
  })

  it('uses the match another sync saved while this one was searching', async () => {
    const { deps, search, inserted } = createSyncDeps(
      [{ sourceId: 'd1', status: 'wish', title: 'Film', aliases: [], year: '2020', markedAt: null }],
      {},
    )
    search.mockImplementationOnce(async () => {
      await deps.importRefCache.put([{ ref: 'douban:d1', mediaKey: 'tmdb:movie:11' }], new Date().toISOString())
      return [mediaItem(22, 'Film')]
    })

    await expect(syncConnector(deps, env, 'user-1', 'connector-1')).resolves.toMatchObject({ imported: 1 })
    expect(inserted.map((record) => record.mediaKey)).toEqual(['tmdb:movie:11'])
  })

  it('retries a Douban miss after 30 days and keeps the recovered match', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { deps, search } = createSyncDeps(
      [{ sourceId: 'd1', status: 'wish', title: 'Missing', aliases: ['Local Title'], year: '2020', markedAt: null }],
      {},
    )
    const sync = () => syncConnector(deps, env, 'user-1', 'connector-1')
    await expect(sync()).resolves.toMatchObject({ imported: 0, unmatched: 1 })
    expect(search.mock.calls.map(([, query]) => query)).toEqual(['Missing', 'Local Title'])
    search.mockClear()

    vi.setSystemTime(new Date('2026-01-30T23:59:59Z'))
    await expect(sync()).resolves.toMatchObject({ imported: 0, unmatched: 1 })
    expect(search).not.toHaveBeenCalled()

    vi.setSystemTime(new Date('2026-01-31T00:00:00Z'))
    search.mockResolvedValueOnce([]).mockResolvedValueOnce([mediaItem(11, 'Local Title')])
    await expect(sync()).resolves.toMatchObject({ imported: 1, unmatched: 0 })
    expect(search.mock.calls.map(([, query]) => query)).toEqual(['Missing', 'Local Title'])
    search.mockClear()

    vi.setSystemTime(new Date('2026-03-15T00:00:00Z'))
    await expect(sync()).resolves.toMatchObject({ imported: 0, unmatched: 0 })
    expect(search).not.toHaveBeenCalled()
  })

  it('limits each Douban sync and keeps the previous import until the full profile is resolved', async () => {
    const entries: ImportedLibraryEntry[] = [
      { sourceId: 'd1', status: 'wish', title: 'Saved Movie', aliases: [], year: '2020', markedAt: null },
    ]
    const { deps, search } = createSyncDeps(entries, { 'Saved Movie': [mediaItem(11, 'Saved Movie')] })
    const sync = () => syncConnector(deps, env, 'user-1', 'connector-1')
    const source = { connectorId: 'connector-1' }
    await sync()
    search.mockClear()

    entries.splice(
      0,
      1,
      ...Array.from(
        { length: 51 },
        (_, index): ImportedLibraryEntry => ({
          sourceId: `new-${index}`,
          status: 'wish',
          title: `Missing ${index}`,
          aliases: [],
          year: null,
          markedAt: null,
        }),
      ),
    )
    await expect(sync()).resolves.toMatchObject({ scanned: 51, unmatched: 50 })
    expect(search).toHaveBeenCalledTimes(50)
    expect((await deps.importItemsRepo.list(source)).has('tmdb:movie:11')).toBe(true)
    search.mockClear()

    await expect(sync()).resolves.toMatchObject({ scanned: 51, unmatched: 51 })
    expect(search.mock.calls.map(([, query]) => query)).toEqual(['Missing 50'])
    expect((await deps.importItemsRepo.list(source)).size).toBe(0)
  })

  it('yields to a cooldown started elsewhere before looking up the next alias', async () => {
    const { deps, search, synced } = createSyncDeps(
      [{ sourceId: 'd1', status: 'wish', title: 'Film', aliases: ['Alias'], year: '2020', markedAt: null }],
      { Alias: [mediaItem(11, 'Alias')] },
    )
    Object.assign(deps.connectorsRepo, {
      listEnabled: async () => [connectorRecord],
    })
    search.mockImplementationOnce(async () => {
      await deps.siteSettings.set('metadata_busy_until', Date.now() + 60_000, Date.now())
      return []
    })

    await expect(syncEnabledConnectors(deps, env)).rejects.toBeInstanceOf(MetadataBusyError)
    expect(search.mock.calls.map(([, query]) => query)).toEqual(['Film'])
    expect(synced).toEqual([])

    await deps.siteSettings.delete(['metadata_busy_until'], Date.now())
    await syncEnabledConnectors(deps, env)
    expect(search.mock.calls.map(([, query]) => query)).toEqual(['Film', 'Film', 'Alias'])
    expect(synced[0].result).toMatchObject({ imported: 1, unmatched: 0 })
  })

  it('reserves lookup capacity for new Douban subjects ahead of expired misses', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-02-01T00:00:00Z'))
    const misses = Array.from(
      { length: 50 },
      (_, index): ImportedLibraryEntry => ({
        sourceId: `miss-${index}`,
        status: 'wish',
        title: `Missing ${index}`,
        aliases: [],
        year: null,
        markedAt: null,
      }),
    )
    const { deps, search } = createSyncDeps(
      [...misses, { sourceId: 'new', status: 'wish', title: 'New Film', aliases: [], year: '2020', markedAt: null }],
      { 'New Film': [mediaItem(22, 'New Film')] },
    )
    await deps.importRefCache.put(
      misses.map(({ sourceId }) => ({ ref: `douban:${sourceId}`, mediaKey: null })),
      '2026-01-01T00:00:00.000Z',
    )

    await expect(syncConnector(deps, env, 'user-1', 'connector-1')).resolves.toMatchObject({ imported: 1 })
    expect(search).toHaveBeenCalledTimes(50)
    expect(search.mock.calls.map(([, query]) => query)).toContain('New Film')
  })

  it('records importer errors and rethrows them', async () => {
    const { deps, synced } = createSyncDeps([], {}, async () => {
      throw new Error('Douban profile is unreachable.')
    })

    await expect(syncConnector(deps, env, 'user-1', 'connector-1')).rejects.toThrow()
    expect(synced).toEqual([{ id: 'connector-1', result: null, error: 'Connector synchronization failed.' }])
  })

  it('never asks a linked profile to sign in, and says when the profile no longer exists [spec: imports/music-profile-link]', async () => {
    const updateState = vi.fn(async () => null)
    const markSynced = vi.fn(async () => undefined)
    const opened: unknown[] = []
    const listPlaylists = vi.fn()
    let findProfile = async (): Promise<unknown[]> => {
      throw new Error('Netease session expired, login required')
    }
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: {
        get: async () => ({ ...connectorRecord, kind: 'netease', externalAccountId: '404' }),
        markSynced,
        updateState,
      },
      musicSourcesRepo: { findByPlatform: async () => null },
      musicPlatforms: new Map([
        ['netease', neteasePlatform({ opened, session: { findProfile: () => findProfile(), listPlaylists } })],
      ]),
    } as never as Deps

    // An error that reads like a lost sign-in does not ask the member to sign in: they never did.
    await expect(syncConnector(deps, env, 'user-1', 'connector-1')).rejects.toThrow()
    expect(updateState).not.toHaveBeenCalled()

    findProfile = async () => []
    await expect(syncConnector(deps, env, 'user-1', 'connector-1')).rejects.toThrow()
    expect(markSynced).toHaveBeenLastCalledWith(
      'connector-1',
      null,
      'This profile no longer exists. Link your profile again.',
    )
    expect(listPlaylists).not.toHaveBeenCalled()
    expect(updateState).not.toHaveBeenCalled()
    // With no music source, the profile is read anonymously.
    expect(opened).toEqual([null, null])
  })

  it('fails when the connector is not configured', async () => {
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async () => null },
    } as never as Deps
    await expect(syncConnector(deps, env, 'user-1', 'connector-1')).rejects.toThrow('Connector was not found.')
  })

  it('synchronizes tracks only for selected Netease playlists, without member credentials [spec: imports/music-profile-link]', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const secret = 'test-connector-secret-with-32-chars!'
    const remotePlaylists = ['remote-1', 'remote-2', 'remote-3'].map((externalId, index) => ({
      externalId,
      title: `Playlist ${index + 1}`,
      description: null,
      coverUrl: null,
      ownerName: 'Music Fan',
      trackCount: 1,
      remoteUpdatedAt: null,
    }))
    const existing = remotePlaylists.map((playlist, index) => ({
      id: `playlist-${index + 1}`,
      kind: 'playlist' as const,
      provider: 'netease' as const,
      ...playlist,
      libraryAddedAt: index < 2 ? '2026-07-20T00:00:00.000Z' : null,
      lastSyncedAt: null,
      createdAt: '2026-07-20T00:00:00.000Z',
      updatedAt: '2026-07-20T00:00:00.000Z',
    }))
    const fetchedTrackPlaylists: string[] = []
    const replacedCollections: string[] = []
    const replacedTracks: unknown[][] = []
    const availabilityChecks: string[][] = []
    const availabilityUpdates: unknown[] = []
    const availabilityAccounts: unknown[] = []
    const getReleases = vi.fn(async () => [
      {
        externalId: 'album-1',
        title: 'Canonical Album',
        artists: ['Album Artist'],
        releaseDate: '2024-03-02',
        releaseType: 'album',
        providerReleaseType: 'Album',
        coverUrl: 'https://img.test/album.jpg',
      },
    ])
    const openedWith: unknown[] = []
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: {
        get: async () => ({ ...connectorRecord, kind: 'netease' as const, externalAccountId: '32953014' }),
        markSynced: async () => undefined,
      },
      // The instance's NetEase music source, whose account checks availability for every member.
      musicSourcesRepo: {
        findByPlatform: async () => ({
          id: 'source-1',
          platform: 'netease',
          enabled: true,
          status: 'connected',
          credentialsEncrypted: await encryptConnectorCredentials(secret, ['MUSIC_U=instance-account']),
        }),
        update: async () => null,
      },
      musicPlatforms: new Map([
        [
          'netease',
          neteasePlatform({
            opened: openedWith,
            session: {
              findProfile: async (input: string) => [
                { externalAccountId: input, displayName: 'Music Fan', avatarUrl: null },
              ],
              listPlaylists: async (profileId: string) => {
                expect(profileId).toBe('32953014')
                return remotePlaylists
              },
              listTracks: async (playlistId: string) => {
                fetchedTrackPlaylists.push(playlistId)
                return [
                  {
                    provider: 'netease' as const,
                    externalId: `track-${playlistId}`,
                    mediaKey: `netease:track:${playlistId}`,
                    title: `Track ${playlistId}`,
                    artists: ['Artist'],
                    release: {
                      provider: 'netease',
                      externalId: 'album-1',
                      title: 'Compact Album Name',
                      artists: [],
                      releaseDate: null,
                      releaseType: 'unknown',
                      providerReleaseType: null,
                      coverUrl: null,
                      metadataUpdatedAt: null,
                      discNumber: 1,
                      trackNumber: 2,
                    },
                    coverUrl: null,
                    durationMs: null,
                    isrcs: [],
                  },
                ]
              },
              getReleases,
              checkTrackAvailability: async (trackIds: string[]) => {
                availabilityChecks.push(trackIds)
                availabilityAccounts.push(openedWith.at(-1))
                return {
                  results: new Map([
                    [
                      trackIds[0] ?? '',
                      { status: 'available' as const, reason: null, providerCode: '200', providerDetails: {} },
                    ],
                  ]),
                  interrupted: {
                    reason: 'rate_limited' as const,
                    providerCode: '429',
                    message: 'Netease request failed: 429',
                  },
                }
              },
            },
          }),
        ],
      ]),
      musicCollectionsRepo: {
        // No playlist has automatic requests on, so the sync requests nothing.
        get: async () => null,
        listForConnector: async () => existing,
        upsert: async (userId: string, input: Parameters<Deps['musicCollectionsRepo']['upsert']>[1]) => ({
          id: existing.find((item) => item.externalId === input.externalId)?.id ?? 'unexpected-playlist',
          userId,
          ...input,
        }),
        replaceTracks: async (collectionId: string, playlistTracks: unknown[]) => {
          replacedCollections.push(collectionId)
          replacedTracks.push(playlistTracks)
        },
        listReleaseMetadata: async () => [],
        updateSnapshot: async () => existing[0],
        deleteMissingConnectorCollections: async () => undefined,
        listTracksForAvailabilityCheck: async () => [
          musicTrackRecord('track-1', 'track-remote-1'),
          musicTrackRecord('track-2', 'track-remote-2'),
        ],
        setTrackAvailabilities: async (musicSourceId: string, updates: unknown[]) => {
          expect(musicSourceId).toBe('source-1')
          availabilityUpdates.push(...updates)
        },
      },
    } as never as Deps

    const result = await syncConnector(
      deps,
      { connectorCredentialsSecret: secret } as Env,
      'user-1',
      'connector-1',
      'manual',
    )

    expect(fetchedTrackPlaylists).toEqual(['remote-1', 'remote-2'])
    expect(replacedCollections).toEqual(['playlist-1', 'playlist-2'])
    expect(getReleases).toHaveBeenCalledOnce()
    expect(getReleases).toHaveBeenCalledWith(['album-1'])
    expect(replacedTracks[0]?.[0]).toMatchObject({
      release: {
        title: 'Canonical Album',
        artists: ['Album Artist'],
        releaseDate: '2024-03-02',
        releaseType: 'album',
        providerReleaseType: 'Album',
        discNumber: 1,
        trackNumber: 2,
        metadataUpdatedAt: expect.any(String),
      },
      coverUrl: 'https://img.test/album.jpg',
    })
    // The profile's playlists are read with the music source's account (fewer rate limits); the
    // member has no sign-in.
    expect(openedWith[0]).toEqual(['MUSIC_U=instance-account'])
    expect(availabilityChecks).toEqual([['track-remote-1', 'track-remote-2']])
    // Checked with the music source's account, not the member's sign-in.
    expect(availabilityAccounts).toEqual([['MUSIC_U=instance-account']])
    expect(availabilityUpdates).toEqual([
      {
        trackId: 'track-1',
        status: 'available',
        reason: null,
        providerCode: '200',
        providerDetails: {},
        checkedAt: expect.any(String),
      },
      {
        trackId: 'track-2',
        status: 'unknown',
        reason: 'rate_limited',
        providerCode: '429',
        providerDetails: {},
        checkedAt: expect.any(String),
      },
    ])
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('music_source.availability.interrupted'))
    expect(result).toEqual({
      capability: 'music.playlists.read',
      playlists: 3,
      selectedPlaylists: 2,
      tracks: 2,
    })
  })
})

describe('saveConnectorPlaylistSelection', () => {
  it('reads only selected owned playlists and rejects a missing music connector', async () => {
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: vi.fn(async () => ({ ...connectorRecord, kind: 'netease' })) },
      musicPlatforms: new Map([['netease', neteasePlatform()]]),
      musicCollectionsRepo: {
        listForConnector: async () => [
          { id: 'z', libraryAddedAt: 'now' },
          { id: 'a', libraryAddedAt: 'now' },
          { id: 'b', libraryAddedAt: null },
        ],
      },
    } as unknown as Deps
    await expect(getConnectorPlaylistSelection(deps, 'user-1', 'connector-1')).resolves.toEqual({
      selectedPlaylistIds: ['a', 'z'],
    })
    vi.mocked(deps.connectorsRepo.get).mockResolvedValue(null)
    await expect(getConnectorPlaylistSelection(deps, 'user-1', 'connector-1')).rejects.toThrow(
      'Music connector was not found',
    )
    const unlocked = {
      ...deps,
      dispatchLanesRepo: { acquire: async () => ({ acquired: true }), release: async () => undefined },
    } as unknown as Deps
    await expect(saveConnectorPlaylistSelection(unlocked, 'user-1', 'missing', [])).rejects.toThrow(
      'Music connector was not found',
    )
  })
  it('reuses an unchanged policy revision and creates a new sync when selection changes back', async () => {
    let connector = { ...connectorRecord, kind: 'netease' as const }
    const jobs = new Map<string, ConnectorSyncJobRecord>()
    const enqueue = vi.fn(async () => undefined)
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: {
        get: async () => connector,
        updateState: async (_user: string, _id: string, input: { settings: Record<string, string> }) => {
          connector = { ...connector, settings: input.settings }
          return connector
        },
      },
      musicCollectionsRepo: {
        listForConnector: async () => [{ id: 'playlist-1' }],
        setLibrarySelections: async () => undefined,
      },
      musicPlatforms: new Map([['netease', neteasePlatform()]]),
      connectorSyncJobsRepo: {
        findByIdempotency: async (_user: string, key: string) => jobs.get(key) ?? null,
        create: async (job: ConnectorSyncJobRecord) => {
          jobs.set(job.idempotencyKey, job)
          return true
        },
      },
      connectorSyncQueue: { enqueue },
      dispatchLanesRepo: { acquire: async () => ({ acquired: true }), release: async () => undefined },
    } as unknown as Deps
    const first = await saveConnectorPlaylistSelection(deps, 'user-1', connector.id, ['playlist-1'])
    const repeated = await saveConnectorPlaylistSelection(deps, 'user-1', connector.id, ['playlist-1'])
    expect(repeated.syncJob.id).toBe(first.syncJob.id)
    expect(jobs.size).toBe(1)
    await saveConnectorPlaylistSelection(deps, 'user-1', connector.id, [])
    const restored = await saveConnectorPlaylistSelection(deps, 'user-1', connector.id, ['playlist-1'])
    expect(restored.syncJob.id).not.toBe(first.syncJob.id)
    expect(jobs.size).toBe(3)
  })

  it('saves the complete selection once and queues one background sync', async () => {
    const playlist: MusicCollectionSummary = {
      id: 'playlist-1',
      kind: 'playlist',
      provider: 'netease',
      externalId: 'remote-playlist-1',
      title: 'Daily Mix',
      description: null,
      coverUrl: null,
      ownerName: 'Music Fan',
      trackCount: 35,
      libraryAddedAt: null,
      remoteUpdatedAt: null,
      lastSyncedAt: null,
      createdAt: '2026-07-20T00:00:00.000Z',
      updatedAt: '2026-07-20T00:00:00.000Z',
    }
    const savedSelections: string[][] = []
    const enqueue = vi.fn(async () => undefined)
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: {
        get: async () => ({ ...connectorRecord, kind: 'netease' as const }),
        updateState: async () => ({ ...connectorRecord, kind: 'netease' as const }),
      },
      musicCollectionsRepo: {
        listForConnector: async () => [playlist],
        setLibrarySelections: async (_userId: string, _connectorId: string, selectedPlaylistIds: string[]) =>
          savedSelections.push(selectedPlaylistIds),
        replaceTracks: async () => {
          throw new Error('Playlist selection must not synchronize tracks.')
        },
      },
      musicPlatforms: new Map([['netease', neteasePlatform()]]),
      connectorSyncJobsRepo: { findByIdempotency: async () => null, create: async () => true },
      connectorSyncQueue: { enqueue },
      dispatchLanesRepo: { acquire: async () => ({ acquired: true }), release: async () => undefined },
    } as never as Deps

    await expect(
      saveConnectorPlaylistSelection(deps, 'user-1', 'connector-1', ['playlist-1', 'playlist-1']),
    ).resolves.toMatchObject({ selectedPlaylistIds: ['playlist-1'], syncJob: { status: 'queued' } })
    expect(savedSelections).toEqual([['playlist-1']])
    expect(enqueue).toHaveBeenCalledOnce()
    expect(enqueue).toHaveBeenCalledWith({
      userId: 'user-1',
      connectorId: 'connector-1',
      jobId: expect.any(String),
    })
  })

  it('rejects playlists outside the connector without saving or queuing', async () => {
    const setLibrarySelections = vi.fn()
    const enqueue = vi.fn()
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async () => ({ ...connectorRecord, kind: 'netease' as const }) },
      musicCollectionsRepo: { listForConnector: async () => [], setLibrarySelections },
      musicPlatforms: new Map([['netease', neteasePlatform()]]),
      connectorSyncJobsRepo: { findByIdempotency: async () => null, create: async () => true },
      connectorSyncQueue: { enqueue },
      dispatchLanesRepo: { acquire: async () => ({ acquired: true }), release: async () => undefined },
    } as never as Deps

    await expect(saveConnectorPlaylistSelection(deps, 'user-1', 'connector-1', ['unknown-playlist'])).rejects.toThrow(
      'Connector playlist was not found.',
    )
    expect(setLibrarySelections).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })
})

describe('enqueueConnectorSync', () => {
  it('queues an existing connector without running the sync inline', async () => {
    const enqueue = vi.fn(async () => undefined)
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async () => connectorRecord },
      connectorSyncJobsRepo: { findByIdempotency: async () => null, create: async () => true },
      connectorSyncQueue: { enqueue },
    } as never as Deps

    const job = await enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')

    expect(job).toMatchObject({ connectorId: 'connector-1', status: 'queued', result: null, error: null })
    expect(enqueue).toHaveBeenCalledWith({
      userId: 'user-1',
      connectorId: 'connector-1',
      jobId: job.id,
    })
  })

  it('leaves a durable job queued when publication outcome is uncertain', async () => {
    const claim = vi.fn()
    const fail = vi.fn()
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async () => connectorRecord },
      connectorSyncJobsRepo: {
        findByIdempotency: async () => null,
        create: async () => true,
        claim,
        fail,
      },
      connectorSyncQueue: { enqueue: async () => Promise.reject(new Error('Queue unavailable.')) },
    } as never as Deps

    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).rejects.toThrow()
    expect(claim).not.toHaveBeenCalled()
    expect(fail).not.toHaveBeenCalled()
  })

  it('reuses an idempotent request and rejects the key for different content', async () => {
    const existing = {
      id: 'job-1',
      userId: 'user-1',
      connectorId: 'connector-1',
      idempotencyKey: 'request-1',
      requestHash: await hashSecret(JSON.stringify({ connectorId: 'connector-1' })),
      status: 'queued' as const,
      result: null,
      error: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      createdAt: '2026-08-04T00:00:00.000Z',
      startedAt: null,
      completedAt: null,
    }
    const enqueue = vi.fn()
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async (_userId: string, id: string) => ({ ...connectorRecord, id }) },
      connectorSyncJobsRepo: { findByIdempotency: async () => existing },
      connectorSyncQueue: { enqueue },
    } as never as Deps

    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).resolves.toMatchObject({
      id: 'job-1',
    })
    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-2', 'request-1')).rejects.toThrow()
    expect(enqueue).toHaveBeenCalledOnce()
    expect(enqueue).toHaveBeenCalledWith({ userId: 'user-1', connectorId: 'connector-1', jobId: 'job-1' })
  })

  it('returns the winner when concurrent creation loses the idempotency race', async () => {
    const requestHash = await hashSecret(JSON.stringify({ connectorId: 'connector-1' }))
    const winner = {
      id: 'winner-job',
      userId: 'user-1',
      connectorId: 'connector-1',
      idempotencyKey: 'request-1',
      requestHash,
      status: 'queued' as const,
      result: null,
      error: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      createdAt: '2026-08-04T00:00:00.000Z',
      startedAt: null,
      completedAt: null,
    }
    let reads = 0
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async () => connectorRecord },
      connectorSyncJobsRepo: {
        findByIdempotency: async () => (++reads === 1 ? null : winner),
        create: async () => false,
      },
      connectorSyncQueue: { enqueue: vi.fn() },
    } as never as Deps

    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).resolves.toMatchObject({
      id: 'winner-job',
    })
    expect(deps.connectorSyncQueue.enqueue).toHaveBeenCalledWith({
      userId: 'user-1',
      connectorId: 'connector-1',
      jobId: 'winner-job',
    })
  })

  it('recovers the crash window after D1 commit and before queue publication', async () => {
    const queued = {
      id: 'orphaned-job',
      userId: 'user-1',
      connectorId: 'connector-1',
      idempotencyKey: 'request-1',
      requestHash: 'hash',
      status: 'queued' as const,
      result: null,
      error: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      createdAt: '2026-08-04T00:00:00.000Z',
      startedAt: null,
      completedAt: null,
    }
    const enqueue = vi.fn(async () => undefined)
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorSyncJobsRepo: { listQueued: async () => [queued] },
      connectorSyncQueue: { enqueue },
    } as never as Deps

    await expect(recoverQueuedConnectorSyncJobs(deps)).resolves.toBe(1)
    expect(enqueue).toHaveBeenCalledWith({ userId: 'user-1', connectorId: 'connector-1', jobId: 'orphaned-job' })
  })
})

describe('connector sync job lifecycle', () => {
  it('persists completion and makes the owned job readable', async () => {
    const result = {
      capability: 'library.import' as const,
      scanned: 0,
      imported: 0,
      saved: 0,
      watched: 0,
      unmatched: 0,
      requested: 0,
    }
    let job = {
      id: 'job-1',
      userId: 'user-1',
      connectorId: 'connector-1',
      idempotencyKey: 'request-1',
      requestHash: 'hash',
      status: 'queued' as 'queued' | 'completed',
      result: null as typeof result | null,
      error: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      createdAt: '2026-08-04T00:00:00.000Z',
      startedAt: null as string | null,
      completedAt: null as string | null,
    }
    const complete = vi.fn(
      async (_id: string, _leaseOwner: string, completedResult: typeof result, completedAt: string) => {
        job = { ...job, status: 'completed', result: completedResult, completedAt }
        return true
      },
    )
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorSyncJobsRepo: {
        claim: async () => true,
        complete,
        fail: vi.fn(),
        get: async (userId: string) => (userId === 'user-1' ? job : null),
      },
      connectorsRepo: {
        get: async () => connectorRecord,
        markSynced: vi.fn(),
      },
      libraryImporters: { douban: { fetchEntries: async () => [] } },
      importItemsRepo: memoryImportItems(),
      importRefCache: { get: async () => new Map() },
      mediaSourcesRepo: {
        findEnabled: async () => ({ credentials: { apiKey: 'key' }, options: {} }),
      },
      mediaProvider: { search: vi.fn() },
    } as never as Deps

    await processConnectorSyncJob(deps, env, {
      type: 'connector_sync',
      userId: 'user-1',
      connectorId: 'connector-1',
      jobId: 'job-1',
    })

    expect(complete).toHaveBeenCalledWith('job-1', expect.any(String), result, expect.any(String))
    await expect(getConnectorSyncJob(deps, 'user-1', 'job-1')).resolves.toMatchObject({ id: 'job-1', result })
    await expect(getConnectorSyncJob(deps, 'user-2', 'job-1')).resolves.toBeNull()
  })

  it('requeues a busy Douban sync when heartbeat renewal loses the lease', async () => {
    vi.useFakeTimers()
    const busy = new MetadataBusyError(60)
    let rejectEntries!: (reason: Error) => void
    const entries = new Promise<ImportedLibraryEntry[]>((_resolve, reject) => {
      rejectEntries = reject
    })
    let startReading!: () => void
    const reading = new Promise<void>((resolve) => {
      startReading = resolve
    })
    const { deps } = createSyncDeps([], {}, () => {
      startReading()
      return entries
    })
    const requeue = vi.fn()
    const fail = vi.fn()
    const renew = vi.fn(async () => false)
    Object.assign(deps, {
      connectorSyncJobsRepo: {
        get: async () => ({ id: 'job-1', connectorId: 'connector-1', status: 'queued' }),
        claim: async () => true,
        renew,
        requeue,
        fail,
      },
    })
    const run = processConnectorSyncJob(deps, env, {
      type: 'connector_sync',
      userId: 'user-1',
      connectorId: 'connector-1',
      jobId: 'job-1',
    })
    await reading
    await vi.advanceTimersByTimeAsync(60_000)
    expect(renew).toHaveBeenCalledOnce()
    rejectEntries(busy)
    await expect(run).rejects.toBe(busy)
    expect(requeue).toHaveBeenCalledWith('job-1', expect.any(String))
    expect(fail).not.toHaveBeenCalled()
  })

  it('records failures and ignores duplicate queue deliveries', async () => {
    const fail = vi.fn()
    const sync = vi.fn()
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorSyncJobsRepo: {
        get: async () => ({ id: 'job-1', userId: 'user-1', connectorId: 'connector-1', status: 'queued' }),
        claim: async () => false,
        fail,
      },
      connectorsRepo: { get: sync },
    } as never as Deps

    await expect(
      processConnectorSyncJob(deps, env, {
        type: 'connector_sync',
        userId: 'user-1',
        connectorId: 'connector-1',
        jobId: 'job-1',
      }),
    ).resolves.toBe(60)

    expect(sync).not.toHaveBeenCalled()
    expect(fail).not.toHaveBeenCalled()
  })

  it('records a terminal failure after a claimed job cannot synchronize', async () => {
    const fail = vi.fn()
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorSyncJobsRepo: {
        get: async () => ({ id: 'job-1', userId: 'user-1', connectorId: 'missing', status: 'queued' }),
        claim: async () => true,
        fail,
      },
      connectorsRepo: { get: async () => null },
    } as never as Deps

    await processConnectorSyncJob(deps, env, {
      type: 'connector_sync',
      userId: 'user-1',
      connectorId: 'missing',
      jobId: 'job-1',
    })

    expect(fail).toHaveBeenCalledWith(
      'job-1',
      expect.any(String),
      'Connector synchronization failed.',
      expect.any(String),
    )
  })
})
