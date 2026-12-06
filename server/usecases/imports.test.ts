import type { Env } from '@server/env'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { createMemoryLibraryCatalog } from '@server/modules/library'
import { createMemoryJobsRepo, createMemorySiteSettings, type Job } from '@server/modules/platform'
import { createMemoryRequestsRepo } from '@server/modules/requests'
import { markedTitles, memoryCatalog, memoryMemberState } from '@server/test-support/memory-music'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  addImportList,
  deleteImportList,
  ImportListUrlError,
  listImportLists,
  RESOLVE_BUDGET,
  requestImportListSync,
  runImportListSyncJob,
  syncDueImportLists,
  syncImportList,
  updateImportList,
} from './import-lists'
import { applyImport, heldMediaKeys, type ImportedTitle } from './imports'
import type { ImportListEntry, ImportListRecord, ImportRefResolution, RequestRecord } from './ports'
import { createRequest } from './requests'
import { proSiteSettings } from './testing/site-settings'
import { memoryTitleSummaries } from './testing/title-summaries'

const env = {} as Env

vi.mock('./media-kinds', async (original) => {
  const real = await original<typeof import('./media-kinds')>()
  const { describedPlainly } = await import('./testing/requested-items')
  return { ...real, requestedItem: describedPlainly(real.requestedItem) }
})

/** Import items kept in memory per source, like the D1 repo. */
function memoryImportItems() {
  type State = { status: 'saved' | 'watched'; requestState: 'none' | 'requested' | 'skipped' | null }
  const items = new Map<string, Map<string, State>>()
  const of = (source: object) => {
    const key = JSON.stringify(source)
    if (!items.has(key)) items.set(key, new Map())
    return items.get(key) as Map<string, State>
  }
  return {
    of,
    list: async (source: object) => new Map(of(source)),
    upsert: async (source: object, writes: Array<{ mediaKey: string } & State>) => {
      for (const write of writes)
        of(source).set(write.mediaKey, { status: write.status, requestState: write.requestState })
    },
    removeMissing: async (source: object, keep: readonly string[]) => {
      for (const key of of(source).keys()) if (!keep.includes(key)) of(source).delete(key)
    },
  }
}

/** Fake ports for importing into one member's library and requesting titles for them. */
function importDeps(
  options: {
    heldMovies?: number[]
    heldSeries?: number[]
    role?: 'admin' | 'user'
    autoApprove?: boolean
    quota?: number | null
  } = {},
) {
  // The catalog knows every title, so marking one reads no card; a request's item is put in the
  // same catalog by its key, read back through the requests repo.
  const { catalog } = memoryCatalog()
  catalog.knows = async () => true
  const memberState = memoryMemberState()
  const library = markedTitles(memberState, 'user-1')
  const libraryCatalog = Object.assign(createMemoryLibraryCatalog(), catalog)
  const requestsRepo = createMemoryRequestsRepo(libraryCatalog)
  /** The requests made, in the order they were made. */
  const requests = async () =>
    (await Promise.all([...requestsRepo.store.rows.keys()].map((id) => requestsRepo.get(id)))).filter(
      (request): request is RequestRecord => request !== null,
    )
  const fulfilments: string[] = []
  const importItemsRepo = memoryImportItems()
  const deps = {
    importItemsRepo,
    siteSettings: createMemorySiteSettings(),
    memberStateRepo: memberState.repo,
    playStateRepo: memberState.playStates,
    mediaFilesRepo: {
      listByTitles: async (_type: string, ids: number[]) =>
        ids.filter((id) => (options.heldMovies ?? []).includes(id)).map((tmdbId) => ({ tmdbId })),
      countSeriesEpisodes: async (ids: number[]) =>
        ids
          .filter((id) => (options.heldSeries ?? []).includes(id))
          .map((tmdbId) => ({ tmdbId, seasonNumber: 1, episodeCount: 8 })),
    },
    membersRepo: { get: async () => ({ role: options.role ?? 'user' }) },
    // Every member has this request policy.
    userSettings: {
      get: async () => ({
        autoApprove: options.autoApprove ?? true,
        weeklyQuotas: { movie: options.quota ?? null, tv: options.quota ?? null, music: null, book: null },
      }),
    },
    requestsRepo,
    libraryCatalog,
    requestFulfilmentQueue: {
      enqueue: async (input: { requestId: string }) => {
        fulfilments.push(input.requestId)
      },
    },
    mediaSourcesRepo: {
      findEnabled: async () => ({ credentials: { apiKey: 'key' }, options: {} }),
    },
    titleSummariesRepo: memoryTitleSummaries(),
    mediaProvider: {
      summary: async (_source: unknown, _kind: string, id: number) => ({
        title: `Title ${id}`,
        releaseYear: '2020',
        posterUrl: null,
      }),
      season: async () => ({ airDate: '2020-01-01', posterUrl: null }),
    },
  }
  return { deps: deps as never as Deps, library, requests, requestsRepo, fulfilments, importItemsRepo }
}

// Marked a day ago: recent enough for any sync to request it (chooseImportRequests).
const markedAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

const saved = (tmdbId: number, kind: 'movie' | 'tv' = 'movie'): ImportedTitle => ({
  kind,
  tmdbId,
  status: 'saved',
  at: markedAt,
})

describe('applyImport', () => {
  it('saves new titles and, under the request policy, asks for them once', async () => {
    const { deps, library, requests, fulfilments } = importDeps()
    const source = { listId: 'list-1' }

    const first = await applyImport(deps, env, 'user-1', source, [saved(1), saved(2, 'tv')], 'request', {
      prune: true,
    })
    expect(first).toEqual({ titles: 2, added: 2, saved: 2, watched: 0, requested: 2 })
    expect(library.get('tmdb:movie:1')).toMatchObject({ savedAt: markedAt, watchedAt: null })
    expect((await requests()).map((request) => [request.mediaKey, request.seasonNumber, request.status])).toEqual([
      ['tmdb:movie:1', null, 'approved'],
      ['tmdb:tv:2', 1, 'approved'],
    ])
    expect(fulfilments).toHaveLength(2)

    // The next sync knows both titles and asks for nothing again; a new title is asked for.
    const second = await applyImport(deps, env, 'user-1', source, [saved(1), saved(2, 'tv'), saved(3)], 'request', {
      prune: true,
    })
    expect(second).toMatchObject({ added: 1, saved: 1, requested: 1 })
    expect((await requests()).map((request) => request.mediaKey)).toEqual(['tmdb:movie:1', 'tmdb:tv:2', 'tmdb:movie:3'])
  })

  it('only saves under the save policy, and later asks only for titles added after the switch', async () => {
    const { deps, requests } = importDeps()
    const source = { connectorId: 'trakt-1' }
    await applyImport(deps, env, 'user-1', source, [saved(1)], 'save', { prune: true })
    expect(await requests()).toHaveLength(0)

    const outcome = await applyImport(deps, env, 'user-1', source, [saved(1), saved(2)], 'request', { prune: true })
    expect(outcome).toMatchObject({ added: 1, requested: 1 })
    expect((await requests()).map((request) => request.mediaKey)).toEqual(['tmdb:movie:2'])
  })

  it('does not ask for what the library already holds', async () => {
    const { deps, requests } = importDeps({ heldMovies: [1], heldSeries: [2] })
    const outcome = await applyImport(deps, env, 'user-1', { listId: 'l' }, [saved(1), saved(2, 'tv')], 'request', {
      prune: true,
    })
    expect(outcome).toMatchObject({ requested: 0 })
    expect(await requests()).toHaveLength(0)
  })

  it('marks watched titles watched without requesting them, and watched wins over wanted', async () => {
    const { deps, library, requests } = importDeps()
    const outcome = await applyImport(
      deps,
      env,
      'user-1',
      { connectorId: 'c' },
      [saved(5), { kind: 'movie', tmdbId: 5, status: 'watched', at: '2026-10-01T00:00:00.000Z' }],
      'request',
      { prune: true },
    )
    expect(outcome).toMatchObject({ titles: 1, saved: 0, watched: 1, requested: 0 })
    expect(library.get('tmdb:movie:5')?.watchedAt).toBe('2026-10-01T00:00:00.000Z')
    expect(await requests()).toHaveLength(0)
  })

  it('leaves a title the weekly quota refused for a later sync', async () => {
    const { deps, requests, importItemsRepo } = importDeps({ quota: 0 })
    const source = { listId: 'l' }
    const outcome = await applyImport(deps, env, 'user-1', source, [saved(1)], 'request', { prune: true })
    expect(outcome).toMatchObject({ saved: 1, requested: 0 })
    expect(await requests()).toHaveLength(0)
    expect(importItemsRepo.of(source).get('tmdb:movie:1')).toEqual({ status: 'saved', requestState: null })
  })

  it('records an open request as asked for, and a pending request is not fulfilled yet', async () => {
    const { deps, requests, fulfilments, importItemsRepo } = importDeps({ autoApprove: false })
    // Another member's open request for the first title.
    await createRequest(deps, { userId: 'user-2', isAdmin: false }, { mediaKey: 'tmdb:movie:1' })
    const source = { listId: 'l' }
    await applyImport(deps, env, 'user-1', source, [saved(1), saved(2)], 'request', { prune: true })
    expect(importItemsRepo.of(source).get('tmdb:movie:1')?.requestState).toBe('skipped')
    expect((await requests())[1]).toMatchObject({ mediaKey: 'tmdb:movie:2', status: 'pending' })
    expect(fulfilments).toHaveLength(0)
  })

  it('keeps a title for a later sync when a request fails unexpectedly', async () => {
    const { deps, requestsRepo, importItemsRepo } = importDeps()
    vi.spyOn(requestsRepo, 'create').mockRejectedValueOnce(new Error('D1 down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const source = { listId: 'l' }
    await applyImport(deps, env, 'user-1', source, [saved(1)], 'request', { prune: true })
    expect(importItemsRepo.of(source).get('tmdb:movie:1')?.requestState).toBeNull()
    expect(warn).toHaveBeenCalled()
  })

  it('forgets titles dropped from the source only when pruning', async () => {
    const { deps, importItemsRepo } = importDeps()
    const source = { listId: 'l' }
    await applyImport(deps, env, 'user-1', source, [saved(1), saved(2)], 'save', { prune: true })
    await applyImport(deps, env, 'user-1', source, [saved(1)], 'save', { prune: false })
    expect([...importItemsRepo.of(source).keys()]).toEqual(['tmdb:movie:1', 'tmdb:movie:2'])
    await applyImport(deps, env, 'user-1', source, [saved(1)], 'save', { prune: true })
    expect([...importItemsRepo.of(source).keys()]).toEqual(['tmdb:movie:1'])
  })
})

describe('heldMediaKeys', () => {
  it('reports the films and series the library has files for', async () => {
    const { deps } = importDeps({ heldMovies: [1], heldSeries: [9] })
    const held = await heldMediaKeys(deps, ['tmdb:movie:1', 'tmdb:movie:2', 'tmdb:tv:9', 'openlibrary:work:OL1W'])
    expect([...held].sort()).toEqual(['tmdb:movie:1', 'tmdb:tv:9'])
  })
})

// List links (import-lists.ts) over the same fakes.

afterEach(() => vi.restoreAllMocks())

function listDeps(
  options: {
    entries?: ImportListEntry[]
    title?: string
    letterboxd?: Record<string, { kind: 'movie' | 'tv'; tmdbId: number } | null | 'error'>
    heldMovies?: number[]
    tmdbList?: { name: string; items: Array<{ kind: 'movie' | 'tv'; tmdbId: number }> } | null
  } = {},
) {
  const base = importDeps({ heldMovies: options.heldMovies, role: 'admin' })
  const lists = new Map<string, ImportListRecord>()
  const queued: Array<{ userId: string; listId: string }> = []
  const jobsRepo = createMemoryJobsRepo()
  const cache = new Map<string, ImportRefResolution>()
  const lookups: string[] = []
  const deps = Object.assign(base.deps, {
    // Pro, as the last license sync left it: these tests follow several lists (ADR 0010).
    siteSettings: proSiteSettings(),
    importListsRepo: {
      list: async (userId: string) => [...lists.values()].filter((list) => list.userId === userId),
      get: async (userId: string, id: string) => {
        const list = lists.get(id)
        return list?.userId === userId ? list : null
      },
      listAll: async () => [...lists.values()],
      create: async (record: ImportListRecord) => {
        if ([...lists.values()].some((list) => list.externalId === record.externalId)) return false
        lists.set(record.id, record)
        return true
      },
      update: async (userId: string, id: string, input: Partial<ImportListRecord>) => {
        const list = lists.get(id)
        if (list?.userId !== userId) return null
        const next = { ...list, ...input }
        lists.set(id, next)
        return next
      },
      delete: async (userId: string, id: string) => lists.get(id)?.userId === userId && lists.delete(id),
      markSynced: async (id: string, input: Record<string, unknown>, now: string) => {
        const list = lists.get(id) as ImportListRecord
        lists.set(
          id,
          'error' in input
            ? { ...list, lastError: input.error as string, lastSyncedAt: now }
            : {
                ...list,
                title: input.title as string,
                itemCount: input.itemCount as number,
                inLibraryCount: input.inLibraryCount as number,
                lastResult: input.result as ImportListRecord['lastResult'],
                lastError: null,
                lastSyncedAt: now,
              },
        )
      },
    },
    jobsRepo,
    jobQueue: {
      send: async (jobId: string) =>
        void queued.push(jobsRepo.rows.get(jobId)?.payload as { userId: string; listId: string }),
    },
    importRefCache: {
      get: async (refs: readonly string[]) =>
        new Map(
          refs.flatMap((ref) => {
            const resolution = cache.get(ref)
            return resolution ? [[ref, resolution]] : []
          }),
        ),
      put: async (entries: Array<{ ref: string; mediaKey: string | null }>, resolvedAt: string) => {
        const saved = new Map<string, ImportRefResolution>()
        for (const { ref, mediaKey } of entries) {
          const resolution = { mediaKey, resolvedAt }
          cache.set(ref, resolution)
          saved.set(ref, resolution)
        }
        return saved
      },
    },
    importListFetcher: {
      fetch: async () => ({ title: options.title ?? 'Best of the 2020s', entries: options.entries ?? [] }),
      resolveLetterboxdFilm: async (slug: string) => {
        lookups.push(slug)
        const found = options.letterboxd?.[slug]
        if (found === 'error') throw new Error('403')
        return found ?? null
      },
    },
  })
  Object.assign(deps.mediaProvider, {
    list: async () => options.tmdbList ?? null,
  })
  return { ...base, deps: deps as never as Deps, lists, queued, cache, lookups }
}

describe('following lists', () => {
  it('adds a list from its link, queues its first sync, and refuses the same list twice', async () => {
    const { deps, queued } = listDeps()
    const list = await addImportList(deps, 'user-1', {
      url: 'https://letterboxd.com/dave/list/best/',
      frequency: 'daily',
      policy: 'request',
    })
    expect(list).toMatchObject({
      provider: 'letterboxd',
      url: 'https://letterboxd.com/dave/list/best/',
      title: 'Letterboxd dave/best',
      policy: 'request',
      itemCount: 0,
    })
    expect(queued).toEqual([{ userId: 'user-1', listId: list.id }])
    await expect(listImportLists(deps, 'user-1')).resolves.toHaveLength(1)
    await expect(
      addImportList(deps, 'user-1', { url: 'letterboxd.com/dave/list/best', frequency: 'weekly', policy: 'save' }),
    ).rejects.toBeInstanceOf(ResourceConflictError)
    await expect(
      addImportList(deps, 'user-1', { url: 'https://example.com/x', frequency: 'daily', policy: 'save' }),
    ).rejects.toBeInstanceOf(ImportListUrlError)
  })

  it('answers an IMDb link with the way through MDBList instead of reading IMDb', async () => {
    const { deps, queued } = listDeps()
    const added = addImportList(deps, 'user-1', {
      url: 'https://www.imdb.com/list/ls055592025/',
      frequency: 'daily',
      policy: 'save',
    })
    await expect(added).rejects.toMatchObject({ reason: 'imdb', message: expect.stringContaining('MDBList') })
    expect(queued).toEqual([])
  })

  it('changes, syncs on request and removes only the member’s own list', async () => {
    const { deps, queued } = listDeps()
    const list = await addImportList(deps, 'user-1', {
      url: 'https://mdblist.com/lists/a/b',
      frequency: 'daily',
      policy: 'save',
    })
    await expect(updateImportList(deps, 'user-1', list.id, { policy: 'request' })).resolves.toMatchObject({
      policy: 'request',
    })
    await expect(updateImportList(deps, 'user-2', list.id, { policy: 'save' })).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
    await requestImportListSync(deps, 'user-1', list.id)
    expect(queued).toHaveLength(2)
    await expect(requestImportListSync(deps, 'user-2', list.id)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(deleteImportList(deps, 'user-2', list.id)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await deleteImportList(deps, 'user-1', list.id)
    await expect(listImportLists(deps, 'user-1')).resolves.toEqual([])
  })

  it('queues the lists whose daily or weekly sync is due', async () => {
    const { deps, lists, queued } = listDeps()
    const now = Date.parse('2026-12-02T12:00:00.000Z')
    const base = { userId: 'u', provider: 'mdblist', url: 'x', title: 't', policy: 'save' } as const
    for (const [id, frequency, lastSyncedAt] of [
      ['never', 'daily', null],
      ['day-old', 'daily', '2026-12-01T11:00:00.000Z'],
      ['fresh', 'daily', '2026-12-02T06:00:00.000Z'],
      ['week-young', 'weekly', '2026-11-30T12:00:00.000Z'],
    ] as const) {
      lists.set(id, { ...base, id, externalId: id, frequency, lastSyncedAt } as ImportListRecord)
    }
    await expect(syncDueImportLists(deps, now)).resolves.toBe(2)
    expect(queued.map((item) => item.listId)).toEqual(['never', 'day-old'])
  })
})

describe('syncing a list', () => {
  it('saves the list, asks for new titles under auto-request and skips what is held [spec: imports/list-link-sync]', async () => {
    const { deps, lists, requests, library } = listDeps({
      title: 'Letterboxd’s Top 500',
      entries: [
        { type: 'letterboxd', slug: 'harakiri' },
        { type: 'letterboxd', slug: 'unknown-film' },
        { type: 'tmdb', kind: 'movie', tmdbId: 278 },
        { type: 'tmdb', kind: 'tv', tmdbId: 1399 },
      ],
      letterboxd: { harakiri: { kind: 'movie', tmdbId: 14537 }, 'unknown-film': null },
      heldMovies: [278],
    })
    const list = await addImportList(deps, 'user-1', {
      url: 'https://letterboxd.com/official/list/top-500/',
      frequency: 'daily',
      policy: 'request',
    })

    await expect(syncImportList(deps, env, 'user-1', list.id)).resolves.toBe(false)

    expect(lists.get(list.id)).toMatchObject({
      title: 'Letterboxd’s Top 500',
      itemCount: 3,
      inLibraryCount: 1,
      lastError: null,
      lastResult: { scanned: 4, added: 3, requested: 2, unmatched: 1 },
    })
    expect((await requests()).map((request) => request.mediaKey)).toEqual(['tmdb:movie:14537', 'tmdb:tv:1399'])
    expect([...library.keys()].sort()).toEqual(['tmdb:movie:14537', 'tmdb:movie:278', 'tmdb:tv:1399'])
  })

  it('looks a Letterboxd film up once, and continues a long list in later runs', async () => {
    const entries = Array.from({ length: RESOLVE_BUDGET + 2 }, (_, index) => ({
      type: 'letterboxd' as const,
      slug: `film-${index}`,
    }))
    const letterboxd = Object.fromEntries(
      entries.map((entry, index) => [entry.slug, { kind: 'movie' as const, tmdbId: index + 1 }]),
    )
    const { deps, lists, lookups } = listDeps({ entries, letterboxd })
    const list = await addImportList(deps, 'user-1', {
      url: 'https://letterboxd.com/a/list/long/',
      frequency: 'weekly',
      policy: 'save',
    })

    // Each run of the list's sync job looks up what its budget allows, and asks to run again.
    const job = { payload: { userId: 'user-1', listId: list.id } } as unknown as Job
    await expect(runImportListSyncJob(deps, env, job)).resolves.toMatchObject({ status: 'queued' })
    expect(lookups).toHaveLength(RESOLVE_BUDGET)
    expect(lists.get(list.id)?.itemCount).toBe(RESOLVE_BUDGET + 2)
    await expect(runImportListSyncJob(deps, env, job)).resolves.toEqual({ status: 'succeeded' })
    expect(lookups).toHaveLength(RESOLVE_BUDGET + 2)
  })

  it('stops continuing when look-ups keep failing', async () => {
    const { deps } = listDeps({
      entries: [{ type: 'letterboxd', slug: 'blocked' }],
      letterboxd: { blocked: 'error' },
    })
    const list = await addImportList(deps, 'user-1', {
      url: 'https://letterboxd.com/a/list/b/',
      frequency: 'daily',
      policy: 'save',
    })
    await expect(syncImportList(deps, env, 'user-1', list.id)).resolves.toBe(false)
  })

  it('reads a TMDB list through the media provider', async () => {
    const { deps, lists } = listDeps({ tmdbList: { name: 'Best of 2020', items: [{ kind: 'movie', tmdbId: 550 }] } })
    const list = await addImportList(deps, 'user-1', {
      url: 'https://www.themoviedb.org/list/42',
      frequency: 'daily',
      policy: 'save',
    })
    await syncImportList(deps, env, 'user-1', list.id)
    expect(lists.get(list.id)).toMatchObject({ title: 'Best of 2020', itemCount: 1 })
  })

  it('records why a list could not be read', async () => {
    const { deps, lists } = listDeps({ tmdbList: null })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const list = await addImportList(deps, 'user-1', {
      url: 'https://www.themoviedb.org/list/404',
      frequency: 'daily',
      policy: 'save',
    })
    await expect(syncImportList(deps, env, 'user-1', list.id)).resolves.toBe(false)
    expect(lists.get(list.id)?.lastError).toBe('The list was not found. Is it public?')
    await expect(syncImportList(deps, env, 'user-1', 'missing')).resolves.toBe(false)
  })
})
