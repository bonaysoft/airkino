import { createMemoryUserSettings } from '@server/modules/identity'
import { createMemorySiteSettings } from '@server/modules/platform'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { listContinueWatching, listRecentLibraryTitles } from './home'
import type { IndexedTitle, InProgressRecord, MediaFileRecord } from './ports'
import { memoryTitleSummaries } from './testing/title-summaries'

const unavailableMetadata = {
  siteSettings: createMemorySiteSettings(),
  mediaSourcesRepo: { findEnabled: async () => null },
  metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tmdb', providers: async () => ['tmdb'] },
  titleSummariesRepo: memoryTitleSummaries(),
  mediaProvider: {
    summary: async () => {
      throw new Error('Metadata unavailable')
    },
  },
}

const TICKS_PER_MINUTE = 60 * 10_000_000

function record(overrides: Partial<InProgressRecord> & Pick<InProgressRecord, 'tmdbId'>): InProgressRecord {
  return {
    kind: 'movie',
    seasonNumber: null,
    episodeNumber: null,
    title: 'Title',
    episodeTitle: null,
    backdropPath: null,
    posterPath: null,
    stillPath: null,
    positionTicks: 40 * TICKS_PER_MINUTE,
    isPlayed: false,
    runtimeTicks: 100 * TICKS_PER_MINUTE,
    lastPlayedAt: '2026-12-01T20:00:00.000Z',
    ...overrides,
  }
}

describe('continue watching', () => {
  it('keeps stored playback card data without a TMDB source', async () => {
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      mediaSourcesRepo: { findEnabled: async () => null },
      playStateRepo: { listInProgress: async () => [record({ tmdbId: 42 })] },
    } as unknown as Deps
    const page = await listContinueWatching(deps, 'member', 10)
    expect(page.items).toMatchObject([{ tmdbId: 42, title: 'Title' }])
  })

  it('lists each series once at its latest episode, leaving out places not worth resuming', async () => {
    const listInProgress = vi.fn(async () => [
      record({
        kind: 'episode',
        tmdbId: 95396,
        seasonNumber: 1,
        episodeNumber: 3,
        title: 'Severance',
        episodeTitle: 'In Perpetuity',
        backdropPath: '/sev.jpg',
        posterPath: null,
        stillPath: 'https://images.example/still.jpg',
        positionTicks: 30 * TICKS_PER_MINUTE,
        runtimeTicks: 53 * TICKS_PER_MINUTE,
        lastPlayedAt: '2026-12-02T08:00:00Z',
      }),
      // An earlier episode of the same series.
      record({ kind: 'episode', tmdbId: 95396, seasonNumber: 1, episodeNumber: 2 }),
      record({ tmdbId: 693134, title: 'Dune: Part Two', runtimeTicks: null }),
      // Past nine tenths: as good as finished.
      record({ tmdbId: 550, positionTicks: 95 * TICKS_PER_MINUTE }),
      record({ tmdbId: 27205 }),
    ])
    const deps = {
      userSettings: createMemoryUserSettings(),
      ...unavailableMetadata,
      playStateRepo: { listInProgress },
    } as unknown as Deps

    const { items } = await listContinueWatching(deps, 'user-1', 2)

    expect(listInProgress).toHaveBeenCalledWith('user-1', 8)
    expect(items).toEqual([
      {
        kind: 'episode',
        tmdbId: 95396,
        seasonNumber: 1,
        episodeNumber: 3,
        title: 'Severance',
        episodeTitle: 'In Perpetuity',
        backdropUrl: 'https://image.tmdb.org/t/p/w1280/sev.jpg',
        stillUrl: 'https://images.example/still.jpg',
        positionSeconds: 30 * 60,
        durationSeconds: 53 * 60,
        lastPlayedAt: '2026-12-02T08:00:00.000Z',
      },
      expect.objectContaining({ kind: 'movie', tmdbId: 693134, durationSeconds: null, positionSeconds: 40 * 60 }),
    ])
  })

  it('returns the stage title, logo and episode in the requested language', async () => {
    const season = vi.fn(async () => ({ episodes: [{ episodeNumber: 3, title: '永恒' }] }))
    const deps = {
      userSettings: createMemoryUserSettings(),
      ...unavailableMetadata,
      titleSummariesRepo: memoryTitleSummaries(),
      playStateRepo: {
        listInProgress: async () => [
          record({ kind: 'episode', tmdbId: 95396, seasonNumber: 1, episodeNumber: 3, episodeTitle: 'In Perpetuity' }),
        ],
      },
      mediaProvider: {
        summary: async () => ({ title: '人生切割术', logoUrl: 'https://image.tmdb.org/t/p/w500/severance-zh.png' }),
        season,
      },
    } as unknown as Deps
    const { items } = await listContinueWatching(deps, 'user-1', 12, 'zh-CN')
    expect(items).toMatchObject([
      { title: '人生切割术', episodeTitle: '永恒', logoUrl: expect.stringContaining('severance-zh') },
    ])
    expect(season).toHaveBeenCalledOnce()
    expect(season).toHaveBeenCalledWith(expect.objectContaining({ language: 'zh-CN' }), 95396, 1)
  })
})

describe('recently added', () => {
  const day = 24 * 60 * 60 * 1000
  const titles: IndexedTitle[] = [
    { mediaType: 'movie', tmdbId: 550, addedAt: 30 * day, catalog: null },
    { mediaType: 'series', tmdbId: 1399, addedAt: 40 * day, catalog: null },
    { mediaType: 'series', tmdbId: 126308, addedAt: 20 * day, catalog: null },
  ]
  const episode = (tmdbId: number, seasonNumber: number, episodeNumber: number, createdAt: number) =>
    ({ tmdbId, mediaType: 'series', seasonNumber, episodeNumber, createdAt }) as MediaFileRecord

  it('lists the newest additions first, with the episodes a series gained', async () => {
    const listByTitles = vi.fn(async () => [
      episode(1399, 1, 1, day),
      episode(1399, 2, 1, 39 * day),
      episode(1399, 2, 2, 40 * day),
      // Arrived whole.
      episode(126308, 1, 1, 20 * day),
    ])
    const deps = {
      userSettings: createMemoryUserSettings(),
      ...unavailableMetadata,
      mediaFilesRepo: { listTitles: async () => titles, listByTitles },
    } as unknown as Deps

    const { items } = await listRecentLibraryTitles(deps, 3)

    expect(listByTitles).toHaveBeenCalledWith('series', [1399, 126308])
    expect(items.map((item) => [item.mediaKey, item.newEpisodes])).toEqual([
      ['tmdb:tv:1399', { seasonNumber: 2, episodeCount: 2 }],
      ['tmdb:movie:550', null],
      ['tmdb:tv:126308', null],
    ])

    const first = await listRecentLibraryTitles(deps, 1)
    expect(first.items.map((item) => item.mediaKey)).toEqual(['tmdb:tv:1399'])
  })
})
