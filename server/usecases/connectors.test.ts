import { encryptConnectorCredentials } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import { MetadataBusyError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity'
import { metadataCooldownGate, whileMetadataIdle } from '@server/modules/metadata'
import {
  createMemoryJobQueue,
  createMemoryJobsRepo,
  createMemoryLeases,
  createMemorySiteSettings,
  enqueueJob,
  type JobHandlers,
  recoverJobs,
  runJob,
} from '@server/modules/platform'
import {
  memoryConnectorPlaylists,
  memorySongAvailability,
  memorySongLists,
  memorySongs,
} from '@server/test-support/memory-music'
import type { MediaSearchItem } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ConnectorSyncIdempotencyConflictError,
  ConnectorSyncQueueError,
  deleteConnector,
  enqueueConnectorSync,
  getConnectorPlaylistSelection,
  getConnectorSyncJob,
  runConnectorSyncJob,
  saveConnectorPlaylistSelection,
  syncConnector,
  syncEnabledConnectors,
  updateConnector,
} from './connectors'
import type { Deps } from './deps'
import type { ConnectorRecord, ImportedLibraryEntry, ImportRefCache, ImportRefResolution } from './ports'

/** A mark an import made on the member's list, as the library use cases were asked. */
interface ImportMark {
  mediaKey: string
  kind: string
  tmdbId: number | null
  savedAt: string | null
  watchedAt: string | null
}
const importMarks = vi.hoisted(() => [] as ImportMark[])
// The marks are the library's (library.test proves them); here only what an import asks for matters.
vi.mock('./library', async (original) => {
  const mark = (resource: { mediaKey: string; kind: string }, at: string | undefined, watched: boolean) => {
    const tmdbId = Number(resource.mediaKey.split(':').at(-1))
    const time = at ?? new Date().toISOString()
    importMarks.push({
      mediaKey: resource.mediaKey,
      kind: resource.kind,
      tmdbId: Number.isFinite(tmdbId) ? tmdbId : null,
      savedAt: watched ? null : time,
      watchedAt: watched ? time : null,
    })
    return {}
  }
  return {
    ...(await original<typeof import('./library')>()),
    saveLibraryState: vi.fn(async (_deps, _userId, resource, at?: string) => mark(resource, at, false)),
    setWatchedState: vi.fn(async (_deps, _userId, resource, _watched, at?: string) => mark(resource, at, true)),
  }
})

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
  const deleteList = vi.fn(async () => undefined)
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    connectorsRepo: {
      get: async () => ({ ...connectorRecord, updatedAt: 'revision-current' }),
      updateState,
      delete: remove,
    },
    musicPlatforms: new Map(),
    // A playlist the member synced: its list goes with the connector.
    connectorPlaylistsRepo: { listForConnector: async () => [{ id: 'playlist-1', listId: 'list-1' }] },
    songListsRepo: { delete: deleteList },
  } as never as Deps

  await expect(updateConnector(deps, 'user-1', 'connector-1', { enabled: false })).resolves.toMatchObject({
    enabled: false,
  })
  await expect(deleteConnector(deps, 'user-1', 'connector-1')).resolves.toBe(true)
  expect(updateState).toHaveBeenCalledWith('user-1', 'connector-1', { enabled: false }, 'revision-current')
  expect(remove).toHaveBeenCalledWith('user-1', 'connector-1', 'revision-current')
  expect(deleteList).toHaveBeenCalledExactlyOnceWith('list-1')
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
  inserted: ImportMark[]
  synced: Array<{ id: string; result: unknown; error: string | null }>
  search: ReturnType<typeof vi.fn<Deps['mediaProvider']['search']>>
}

function createSyncDeps(
  entries: ImportedLibraryEntry[],
  searchResults: Record<string, MediaSearchItem[]>,
  fetchEntries?: () => Promise<ImportedLibraryEntry[]>,
): SyncFixture {
  importMarks.length = 0
  const inserted = importMarks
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
    // Watched is Played; saving is its own mark, as in Jellyfin.
    expect(inserted.find((record) => record.tmdbId === 22)).toMatchObject({
      mediaKey: 'tmdb:movie:22',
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
    deps.leases = { ...createMemoryLeases(), acquire: vi.fn(async () => false) }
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
    // The member chose the first two playlists: each syncs into a list of theirs.
    const songs = memorySongs()
    const lists = memorySongLists(songs)
    const playlists = memoryConnectorPlaylists({ 'connector-1': { userId: 'user-1', kind: 'netease' } })
    const availability = memorySongAvailability()
    const chosenLists: string[] = []
    for (const [index, playlist] of remotePlaylists.entries()) {
      const record = await playlists.repo.upsert('connector-1', playlist, 1)
      if (index >= 2) continue
      const list = await lists.repo.create('user-1', playlist.title)
      await playlists.repo.setList(record.id, list.id, 1)
      chosenLists.push(list.id)
    }
    const fetchedTrackPlaylists: string[] = []
    const availabilityChecks: string[][] = []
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
      songsRepo: songs.repo,
      songListsRepo: lists.repo,
      // No playlist has automatic requests on, so the sync requests nothing.
      connectorPlaylistsRepo: playlists.repo,
      songAvailabilityRepo: availability.repo,
    } as never as Deps

    const result = await syncConnector(
      deps,
      { connectorCredentialsSecret: secret } as Env,
      'user-1',
      'connector-1',
      'manual',
    )

    expect(fetchedTrackPlaylists).toEqual(['remote-1', 'remote-2'])
    const synced = await Promise.all(chosenLists.map((listId) => lists.repo.entries(listId)))
    expect(synced.map((entries) => entries.map((entry) => entry.song.externalId))).toEqual([
      ['track-remote-1'],
      ['track-remote-2'],
    ])
    expect(getReleases).toHaveBeenCalledOnce()
    expect(getReleases).toHaveBeenCalledWith(['album-1'])
    // The song is a song of the catalog under its album, as the service describes the album.
    expect(synced[0]?.[0]?.song).toMatchObject({
      album: {
        title: 'Canonical Album',
        artists: ['Album Artist'],
        releaseDate: '2024-03-02',
        discNumber: 1,
        trackNumber: 2,
        refreshedAt: expect.any(Number),
      },
      held: false,
    })
    expect((await playlists.repo.listForConnector('connector-1')).map((item) => item.syncedAt !== null)).toEqual([
      true,
      true,
      false,
    ])
    // The profile's playlists are read with the music source's account (fewer rate limits); the
    // member has no sign-in.
    expect(openedWith[0]).toEqual(['MUSIC_U=instance-account'])
    expect(availabilityChecks).toEqual([['track-remote-1', 'track-remote-2']])
    // Checked with the music source's account, not the member's sign-in.
    expect(availabilityAccounts).toEqual([['MUSIC_U=instance-account']])
    const [first, second] = synced.map((entries) => entries[0]?.song.id as string)
    expect([...(await availability.repo.forItems('source-1', [first as string, second as string])).values()]).toEqual([
      {
        itemId: first,
        status: 'available',
        reason: null,
        providerCode: '200',
        providerDetails: {},
        checkedAt: expect.any(Number),
      },
      {
        itemId: second,
        status: 'unknown',
        reason: 'rate_limited',
        providerCode: '429',
        providerDetails: {},
        checkedAt: expect.any(Number),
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

/** The job store, the queue and the leases a sync stands on, in memory. */
function memoryJobs() {
  return { jobsRepo: createMemoryJobsRepo(), jobQueue: createMemoryJobQueue(), leases: createMemoryLeases() }
}

/** Runs the job as the queue consumer does, waiting out AirMeta's cooldown. */
function runSync(deps: Deps, jobId: string) {
  const handlers = {
    connector_sync: whileMetadataIdle(metadataCooldownGate(deps), (job) => runConnectorSyncJob(deps, env, job)),
  } as JobHandlers
  return runJob(deps, jobId, handlers)
}

/** A connector's playlists, the service listed in this order, and the member's lists. */
async function musicSelection(externalIds: string[] = ['remote-1']) {
  const songs = memorySongs()
  const lists = memorySongLists(songs)
  const playlists = memoryConnectorPlaylists({ 'connector-1': { userId: 'user-1', kind: 'netease' } })
  const ids: string[] = []
  for (const externalId of externalIds) {
    const record = await playlists.repo.upsert(
      'connector-1',
      {
        externalId,
        title: `Playlist ${externalId}`,
        description: null,
        coverUrl: null,
        ownerName: 'Music Fan',
        trackCount: 35,
        remoteUpdatedAt: null,
      },
      1,
    )
    ids.push(record.id)
  }
  return { ids, lists, playlists, repos: { songListsRepo: lists.repo, connectorPlaylistsRepo: playlists.repo } }
}

describe('saveConnectorPlaylistSelection', () => {
  it('reads only selected owned playlists and rejects a missing music connector', async () => {
    const music = await musicSelection(['remote-z', 'remote-a', 'remote-b'])
    const [z, a] = music.ids as [string, string, string]
    for (const id of [z, a]) await music.playlists.repo.setList(id, `list-${id}`, 1)
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: vi.fn(async () => ({ ...connectorRecord, kind: 'netease' })) },
      musicPlatforms: new Map([['netease', neteasePlatform()]]),
      ...music.repos,
      ...memoryJobs(),
    } as unknown as Deps
    await expect(getConnectorPlaylistSelection(deps, 'user-1', 'connector-1')).resolves.toEqual({
      selectedPlaylistIds: [z, a].sort(),
    })
    vi.mocked(deps.connectorsRepo.get).mockResolvedValue(null)
    await expect(getConnectorPlaylistSelection(deps, 'user-1', 'connector-1')).rejects.toThrow(
      'Music connector was not found',
    )
    await expect(saveConnectorPlaylistSelection(deps, 'user-1', 'missing', [])).rejects.toThrow(
      'Music connector was not found',
    )
  })

  it('reuses an unchanged policy revision and creates a new sync when selection changes back', async () => {
    let connector = { ...connectorRecord, kind: 'netease' as const }
    const jobs = memoryJobs()
    const music = await musicSelection()
    const [playlistId] = music.ids as [string]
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
      ...music.repos,
      musicPlatforms: new Map([['netease', neteasePlatform()]]),
      ...jobs,
    } as unknown as Deps
    const first = await saveConnectorPlaylistSelection(deps, 'user-1', connector.id, [playlistId])
    const repeated = await saveConnectorPlaylistSelection(deps, 'user-1', connector.id, [playlistId])
    expect(repeated.syncJob.id).toBe(first.syncJob.id)
    expect(jobs.jobsRepo.rows.size).toBe(1)
    await saveConnectorPlaylistSelection(deps, 'user-1', connector.id, [])
    const restored = await saveConnectorPlaylistSelection(deps, 'user-1', connector.id, [playlistId])
    expect(restored.syncJob.id).not.toBe(first.syncJob.id)
    expect(jobs.jobsRepo.rows.size).toBe(3)
  })

  it('saves the complete selection once and queues one background sync', async () => {
    const jobs = memoryJobs()
    const music = await musicSelection(['remote-playlist-1', 'remote-playlist-2'])
    const [chosen, other] = music.ids as [string, string]
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: {
        get: async () => ({ ...connectorRecord, kind: 'netease' as const }),
        updateState: async () => ({ ...connectorRecord, kind: 'netease' as const }),
      },
      ...music.repos,
      musicPlatforms: new Map([['netease', neteasePlatform()]]),
      ...jobs,
    } as never as Deps

    const saved = await saveConnectorPlaylistSelection(deps, 'user-1', 'connector-1', [chosen, chosen])
    expect(saved).toMatchObject({ selectedPlaylistIds: [chosen], syncJob: { status: 'queued' } })
    // The chosen playlist gets an empty list of the member's, which the sync fills.
    const record = await music.playlists.repo.get(chosen)
    expect(record?.listId).toEqual(expect.any(String))
    expect(await music.lists.repo.get('user-1', record?.listId as string)).toMatchObject({
      name: 'Playlist remote-playlist-1',
    })
    expect(await music.lists.repo.entries(record?.listId as string)).toEqual([])
    expect((await music.playlists.repo.get(other))?.listId).toBeNull()
    expect(jobs.jobQueue.sent).toEqual([{ jobId: saved.syncJob.id }])
    expect(jobs.jobsRepo.rows.get(saved.syncJob.id)).toMatchObject({
      kind: 'connector_sync',
      payload: { userId: 'user-1', connectorId: 'connector-1' },
    })

    // Unchosen, it loses its list and stops requesting its songs.
    await music.playlists.repo.setRequestingSongs(chosen, true, 2)
    await saveConnectorPlaylistSelection(deps, 'user-1', 'connector-1', [])
    expect(await music.playlists.repo.get(chosen)).toMatchObject({ listId: null, isRequestingSongs: false })
    expect(await music.lists.repo.get('user-1', record?.listId as string)).toBeNull()
  })

  it('rejects playlists outside the connector without saving or queuing', async () => {
    const jobs = memoryJobs()
    const music = await musicSelection([])
    const create = vi.spyOn(music.lists.repo, 'create')
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async () => ({ ...connectorRecord, kind: 'netease' as const }) },
      ...music.repos,
      musicPlatforms: new Map([['netease', neteasePlatform()]]),
      ...jobs,
    } as never as Deps

    await expect(saveConnectorPlaylistSelection(deps, 'user-1', 'connector-1', ['unknown-playlist'])).rejects.toThrow(
      'Connector playlist was not found.',
    )
    expect(create).not.toHaveBeenCalled()
    expect(jobs.jobQueue.sent).toEqual([])
  })
})

describe('enqueueConnectorSync', () => {
  function fixture() {
    const jobs = memoryJobs()
    const sync = vi.fn()
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async (_userId: string, id: string) => ({ ...connectorRecord, id }), markSynced: sync },
      ...jobs,
    } as never as Deps
    return { deps, sync, ...jobs }
  }

  it('queues an existing connector without running the sync inline', async () => {
    const { deps, sync, jobQueue } = fixture()

    const job = await enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')

    expect(job).toMatchObject({ connectorId: 'connector-1', status: 'queued', result: null, error: null })
    expect(jobQueue.sent).toEqual([{ jobId: job.id }])
    expect(sync).not.toHaveBeenCalled()
  })

  it('leaves a durable job queued when publication outcome is uncertain, and wakes it when asked again', async () => {
    const { deps, jobsRepo, jobQueue } = fixture()
    const send = vi.spyOn(jobQueue, 'send').mockRejectedValueOnce(new Error('Queue unavailable.'))

    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).rejects.toBeInstanceOf(
      ConnectorSyncQueueError,
    )
    const [queued] = [...jobsRepo.rows.values()]
    expect(queued).toMatchObject({ status: 'queued', attempts: 0 })

    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).resolves.toMatchObject({
      id: queued.id,
    })
    expect(send).toHaveBeenLastCalledWith(queued.id, undefined)
    expect(jobsRepo.rows.size).toBe(1)
  })

  it('reuses an idempotent request, finished or not, and rejects the key for different content', async () => {
    const { deps, jobsRepo, jobQueue } = fixture()
    const first = await enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')

    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).resolves.toMatchObject({
      id: first.id,
    })
    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-2', 'request-1')).rejects.toBeInstanceOf(
      ConnectorSyncIdempotencyConflictError,
    )
    // Another member's key of the same name is their own request.
    await expect(enqueueConnectorSync(deps, 'user-2', 'connector-1', 'request-1')).resolves.not.toMatchObject({
      id: first.id,
    })
    expect(jobQueue.sent.filter((message) => message.jobId === first.id)).toHaveLength(2)

    // The sync fails here, as its connector reads nothing; the finished job still answers its key.
    await runSync(deps, first.id)
    jobQueue.sent.length = 0
    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).resolves.toMatchObject({
      id: first.id,
      status: 'failed',
    })
    expect(jobQueue.sent).toEqual([])
    expect(jobsRepo.rows.size).toBe(2)
  })

  it('returns the winner when concurrent creation loses the idempotency race', async () => {
    const { deps, jobsRepo } = fixture()
    const winner = await enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')
    // The first look for the key came before the winner was stored.
    const latest = vi.spyOn(jobsRepo, 'listRecentByKeys').mockResolvedValueOnce([])

    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).resolves.toMatchObject({
      id: winner.id,
    })
    expect(latest).toHaveBeenCalledTimes(2)
    expect(jobsRepo.rows.size).toBe(1)
  })

  it('recovers the crash window after D1 commit and before queue publication', async () => {
    const { deps, jobsRepo, jobQueue } = fixture()
    vi.spyOn(jobQueue, 'send').mockRejectedValueOnce(new Error('Queue unavailable.'))
    await expect(enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')).rejects.toThrow()
    const [orphan] = [...jobsRepo.rows.values()]

    await expect(recoverJobs(deps, 'connector_sync', orphan.createdAt + 60 * 60_000)).resolves.toBe(1)
    expect(jobQueue.send).toHaveBeenLastCalledWith(orphan.id, undefined)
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
    const { deps } = createSyncDeps([], {})
    Object.assign(deps, memoryJobs())
    const job = await enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')

    await runSync(deps, job.id)

    await expect(getConnectorSyncJob(deps, 'user-1', job.id)).resolves.toMatchObject({
      id: job.id,
      status: 'completed',
      result,
      error: null,
      completedAt: expect.any(String),
    })
    await expect(getConnectorSyncJob(deps, 'user-2', job.id)).resolves.toBeNull()
    await expect(getConnectorSyncJob(deps, 'user-1', 'missing')).resolves.toBeNull()
  })

  it('keeps its lease while it reads, and waits out the cooldown when AirMeta says it is busy', async () => {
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
    const fetchEntries = vi.fn(() => {
      startReading()
      return entries
    })
    const { deps, synced } = createSyncDeps([], {}, fetchEntries)
    const jobs = memoryJobs()
    Object.assign(deps, jobs)
    const renew = vi.spyOn(jobs.jobsRepo, 'renew')
    const job = await enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')
    jobs.jobQueue.sent.length = 0

    const run = runSync(deps, job.id)
    await reading
    await vi.advanceTimersByTimeAsync(60_000)
    expect(renew).toHaveBeenCalledOnce()
    rejectEntries(busy)
    await run

    const until = await deps.siteSettings.get('metadata_busy_until')
    expect(jobs.jobsRepo.rows.get(job.id)).toMatchObject({ status: 'queued', attempts: 0, runAfter: until })
    expect(jobs.jobQueue.sent).toEqual([{ jobId: job.id, delaySeconds: 60 }])
    // The connector is not marked failed for a wait.
    expect(synced).toEqual([])

    // A delivery during the cooldown reads nothing and waits again.
    await vi.advanceTimersByTimeAsync(30_000)
    await runSync(deps, job.id)
    expect(fetchEntries).toHaveBeenCalledOnce()
    expect(jobs.jobsRepo.rows.get(job.id)).toMatchObject({ status: 'queued', runAfter: until })
  })

  it('ignores a duplicate queue delivery while another holds the job', async () => {
    const { deps, sync, jobsRepo } = (() => {
      const jobs = memoryJobs()
      const sync = vi.fn(async (_userId: string, id: string) => ({ ...connectorRecord, id }))
      const deps = {
        siteSettings: createMemorySiteSettings(),
        userSettings: createMemoryUserSettings(),
        connectorsRepo: { get: sync },
        ...jobs,
      } as never as Deps
      return { deps, sync, ...jobs }
    })()
    const job = await enqueueConnectorSync(deps, 'user-1', 'connector-1', 'request-1')
    sync.mockClear()
    const now = Date.now()
    await jobsRepo.claim(job.id, 'first-delivery', now, now + 60_000)

    await runSync(deps, job.id)

    expect(sync).not.toHaveBeenCalled()
    expect(jobsRepo.rows.get(job.id)).toMatchObject({ status: 'running', leaseOwner: 'first-delivery' })
  })

  it('records a terminal failure after a claimed job cannot synchronize', async () => {
    const jobs = memoryJobs()
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      connectorsRepo: { get: async () => null },
      ...jobs,
    } as never as Deps
    const { job } = await enqueueJob(deps, {
      kind: 'connector_sync',
      payload: { userId: 'user-1', connectorId: 'missing', requestHash: 'hash' },
    })

    await runSync(deps, job.id)

    await expect(getConnectorSyncJob(deps, 'user-1', job.id)).resolves.toMatchObject({
      status: 'failed',
      error: 'Connector synchronization failed.',
    })
  })
})
