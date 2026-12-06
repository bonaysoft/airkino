import { MetadataBusyError, UpstreamNotFoundError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity'
import { movieKey } from '@server/modules/library'
import type { SourceTarget, TmdbTitleRef } from '@server/modules/metadata'
import { createMemorySiteSettings, type SiteSettings } from '@server/modules/platform'
import { catalogItemId, memoryCatalog, memoryMemberState } from '@server/test-support/memory-music'
import type { MediaSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { listLibrary, saveLibraryState, setWatchedState } from './library'
import { listLibraryTitles } from './library-titles'
import { memoryTitleSummaries } from './testing/title-summaries'
import { listTitleSummaries, readTitleSummary, summaryValue, warmTitleSummaries } from './title-summaries'

const key = 'tmdb:movie:42'
const ref = { kind: 'movie', tmdbId: 42 } as const
const origin = 'https://airmeta.test/v1/tmdb'
const source = { baseUrl: origin, language: 'en-US' }

function film(title: TmdbTitleRef, language = 'en-US'): MediaSearchItem {
  return {
    kind: title.kind,
    id: title.tmdbId,
    title: `${language} ${title.tmdbId}`,
    originalTitle: 'Original',
    overview: '',
    posterUrl: 'https://images.test/poster.jpg',
    backdropUrl: null,
    releaseYear: '2026',
    rating: null,
    genres: ['Drama'],
  }
}

function fixture() {
  const titleSummariesRepo = memoryTitleSummaries()
  // The film the tests save, a work the catalog knows, so saving it reads no card.
  const filmItem = catalogItemId(movieKey(ref.tmdbId))
  const { catalog } = memoryCatalog([movieKey(ref.tmdbId)])
  const memberState = memoryMemberState([
    {
      itemId: filmItem,
      type: 'Movie',
      mediaKey: key,
      title: 'Film',
      year: 2026,
      posterPath: null,
      tmdbId: ref.tmdbId,
      creators: [],
      held: false,
      favoritedAt: null,
      playedAt: null,
      updatedAt: 0,
    },
  ])
  const jobs: Array<() => Promise<void>> = []
  const summaries = vi.fn(async (target: SourceTarget, titles: readonly TmdbTitleRef[]) =>
    titles.map(
      (title): PromiseSettledResult<MediaSearchItem> => ({
        status: 'fulfilled',
        value: film(title, target.language),
      }),
    ),
  )
  const stored = createMemorySiteSettings()
  // The next read of the cooldown answers with this; every other read is the store's.
  let nextCooldown: (() => Promise<number | null>) | undefined
  const siteSettings = {
    ...stored,
    get: ((key) => {
      if (key !== 'metadata_busy_until' || !nextCooldown) return stored.get(key)
      const answer = nextCooldown
      nextCooldown = undefined
      return answer()
    }) as SiteSettings['get'],
  }
  const cooldownReadsNext = (answer: () => Promise<number | null>) => {
    nextCooldown = answer
  }
  const raise = vi.spyOn(siteSettings, 'raise')
  const deps = {
    userSettings: createMemoryUserSettings(),
    titleSummariesRepo,
    defer: (job: () => Promise<void>) => jobs.push(job),
    siteSettings,
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => origin, providers: async () => ['tmdb'] },
    mediaProvider: { summaries },
    libraryCatalog: catalog,
    memberStateRepo: memberState.repo,
    playStateRepo: memberState.playStates,
  } as unknown as Deps
  return { deps, jobs, summaries, cooldownReadsNext, raise }
}

async function savedPage(deps: Deps) {
  return listLibrary(deps, 'member', { page: 1, pageSize: 100, language: 'en-US' })
}

describe('persistent title summaries', () => {
  it('warms a newly saved title so a later list has no AirMeta work [spec: library/new-title-kept]', async () => {
    const { deps, jobs, summaries } = fixture()

    await saveLibraryState(deps, 'member', { ...ref, id: ref.tmdbId }, undefined, { language: 'en-US' })

    expect(summaries).not.toHaveBeenCalled()
    expect(jobs).toHaveLength(1)
    await jobs.shift()?.()
    expect(summaries).toHaveBeenCalledTimes(1)
    const result = await savedPage(deps)
    expect(result.items).toMatchObject([
      { mediaKey: key, title: 'en-US 42', posterUrl: 'https://images.test/poster.jpg' },
    ])
    expect(summaries).toHaveBeenCalledTimes(1)

    await saveLibraryState(deps, 'member', { kind: ref.kind, id: ref.tmdbId }, undefined, { language: 'en-US' })
    await jobs.shift()?.()
    expect(summaries).toHaveBeenCalledTimes(1)

    await setWatchedState(deps, 'member', { kind: ref.kind, id: ref.tmdbId }, true, undefined, { language: 'en-US' })
    await jobs.shift()?.()
    expect(summaries).toHaveBeenCalledTimes(1)
    expect((await savedPage(deps)).items[0].watchedAt).toBeTruthy()
  })

  it('can keep a requested title in the background after returning its display data', async () => {
    const { deps, jobs, summaries } = fixture()
    const result = await readTitleSummary(deps, source, ref, 'background')
    expect(result.title).toBe('en-US 42')
    expect(jobs).toHaveLength(1)
    await expect(deps.titleSummariesRepo.list({ language: 'en-US', isArtworkLocalized: true }, [key])).resolves.toEqual(
      [],
    )
    await jobs.shift()?.()
    expect(await readTitleSummary(deps, source, ref)).toEqual(result)
    expect(summaries).toHaveBeenCalledTimes(1)
  })

  it('deduplicates title IDs and keeps each language and artwork preference independently', async () => {
    const { deps, summaries } = fixture()
    const localized = await listTitleSummaries(deps, [ref, ref], 'zh-CN')
    expect(summaryValue(localized.get(key))?.title).toBe('zh-CN 42')
    expect(summaries).toHaveBeenCalledWith(expect.objectContaining({ language: 'zh-CN' }), [ref])
    expect((await readTitleSummary(deps, source, ref)).title).toBe('en-US 42')
    await readTitleSummary(deps, { ...source, localizedArtwork: false }, ref)
    await readTitleSummary(deps, { ...source, originalLanguage: true }, ref)
    await listTitleSummaries(deps, [ref], 'zh-CN')
    expect(summaries).toHaveBeenCalledTimes(4)
  })

  it('keeps a two-day-old card without scheduling an AirMeta read', async () => {
    const { deps, jobs, summaries } = fixture()
    await deps.titleSummariesRepo.save([
      {
        mediaKey: key,
        language: 'en-US',
        isArtworkLocalized: true,
        summary: film(ref, 'kept'),
        readAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
        retryAt: 0,
      },
    ])

    const kept = await listTitleSummaries(deps, [ref], 'en-US')
    expect(summaryValue(kept.get(key))?.title).toBe('kept 42')
    for (const job of jobs) await job()
    expect(summaries).not.toHaveBeenCalled()
  })

  it('serves stale cards immediately and refreshes at most 50 once the cooldown ends', async () => {
    const { deps, jobs, summaries, cooldownReadsNext } = fixture()
    const titles = Array.from({ length: 55 }, (_, index): TmdbTitleRef => ({ kind: 'movie', tmdbId: index + 1 }))
    const old = Date.now() - 8 * 24 * 60 * 60 * 1000
    await deps.titleSummariesRepo.save(
      titles.map((title) => ({
        mediaKey: `tmdb:movie:${title.tmdbId}`,
        language: 'en-US',
        isArtworkLocalized: true,
        summary: film(title, 'old'),
        readAt: old,
        retryAt: 0,
      })),
    )
    cooldownReadsNext(async () => Date.now() + 60_000)
    const kept = await listTitleSummaries(deps, titles, 'en-US')
    expect(kept.size).toBe(titles.length)
    expect(summaryValue(kept.get(key))?.title).toBe('old 42')
    expect(summaries).not.toHaveBeenCalled()
    await jobs.shift()?.()
    expect(summaries).not.toHaveBeenCalled()

    await listTitleSummaries(deps, titles, 'en-US')
    await jobs.shift()?.()
    expect(summaries).toHaveBeenCalledTimes(1)
    expect(summaries.mock.calls[0][1]).toHaveLength(50)
    expect((await readTitleSummary(deps, source, ref)).title).toBe('en-US 42')
  })

  it('stops background warm-up on a busy batch and preserves single-title errors', async () => {
    const { deps, jobs, summaries, raise } = fixture()
    const titles = Array.from({ length: 51 }, (_, index): TmdbTitleRef => ({ kind: 'movie', tmdbId: index + 1 }))
    const busy = new MetadataBusyError(60)
    summaries.mockResolvedValueOnce(titles.slice(0, 50).map(() => ({ status: 'rejected', reason: busy })))
    warmTitleSummaries(deps, titles, 'en-US')
    await jobs.shift()?.()
    expect(summaries).toHaveBeenCalledTimes(1)
    expect(raise).toHaveBeenCalledExactlyOnceWith('metadata_busy_until', expect.any(Number), expect.any(Number))
    const [, until, now] = raise.mock.calls[0]
    expect(until - now).toBe(60_000)
    summaries.mockResolvedValueOnce([{ status: 'rejected', reason: busy }])
    await expect(readTitleSummary(deps, source, ref)).rejects.toBe(busy)
    await expect(readTitleSummary(deps, source, ref)).resolves.toMatchObject({ id: 42 })
  })

  it('retries timed-out reads after an hour and missing titles after a day', async () => {
    const { deps, summaries } = fixture()
    const another = { ...ref, tmdbId: 43 }
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
    const list = () => listTitleSummaries(deps, [ref, another], 'en-US')
    deps.defer = undefined
    try {
      summaries.mockResolvedValueOnce([
        { status: 'rejected', reason: new UpstreamNotFoundError('Gone') },
        { status: 'rejected', reason: new Error('Timed out') },
      ])
      await list()
      await list()
      expect(summaries).toHaveBeenCalledTimes(1)

      clock.mockReturnValue(Date.now() + 60 * 60 * 1000)
      const next = await list()
      expect(summaries.mock.calls[1][1]).toEqual([another])
      expect(summaryValue(next.get(key))).toBeUndefined()

      clock.mockReturnValue(Date.now() + 23 * 60 * 60 * 1000)
      expect(summaryValue((await list()).get(key))?.id).toBe(ref.tmdbId)
      expect(summaries.mock.calls[2][1]).toEqual([ref])
    } finally {
      clock.mockRestore()
    }
  })

  it('returns the drive list after one foreground batch and defers its writes and remaining reads', async () => {
    const { deps, jobs, summaries } = fixture()
    deps.mediaFilesRepo = {
      listTitles: async () =>
        Array.from({ length: 101 }, (_, index) => ({
          mediaType: 'movie',
          tmdbId: index + 1,
          addedAt: index,
          catalog: null,
        })),
    } as Deps['mediaFilesRepo']
    const page = await listLibraryTitles(deps, { kind: 'all', sort: 'added' }, { userId: 'member' })
    expect(page.items).toHaveLength(101)
    expect(page.items.filter((item) => item.media)).toHaveLength(50)
    expect(summaries).toHaveBeenCalledTimes(1)
    const locale = { language: 'en-US', isArtworkLocalized: true }
    const first = page.items[0].mediaKey
    expect((await deps.titleSummariesRepo.list(locale, [first]))[0]?.summary ?? null).toBeNull()

    for (const job of jobs.splice(0)) await job()
    expect(summaries).toHaveBeenCalledTimes(2)
    expect(summaries.mock.calls[1][1]).toHaveLength(50)
    expect((await deps.titleSummariesRepo.list(locale, [first]))[0]?.summary?.id).toBe(page.items[0].id)
  })

  it('warms at most 50 imported titles in one run when AirMeta is healthy', async () => {
    const { deps, jobs, summaries } = fixture()
    const titles = Array.from({ length: 2000 }, (_, index): TmdbTitleRef => ({ kind: 'movie', tmdbId: index + 1 }))
    warmTitleSummaries(deps, titles, 'en-US')
    await jobs.shift()?.()
    expect(summaries).toHaveBeenCalledTimes(1)
    expect(summaries.mock.calls[0][1]).toHaveLength(50)
  })

  it('contains failures in background D1 work', async () => {
    const { deps, jobs, summaries, cooldownReadsNext } = fixture()
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      cooldownReadsNext(() => Promise.reject(new Error('DB unavailable')))
      warmTitleSummaries(deps, [ref], 'en-US')
      await jobs.shift()?.()
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('title-summaries.refresh.failed'))
      expect(summaries).not.toHaveBeenCalled()
    } finally {
      warning.mockRestore()
    }
  })
})
