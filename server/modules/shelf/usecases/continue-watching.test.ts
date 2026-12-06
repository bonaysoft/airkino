import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import { memoryItemCards } from '@server/test-support/item-cards'
import { describe, expect, it, vi } from 'vitest'
import type { InProgressRecord } from '../ports'
import { listContinueWatching } from './continue-watching'
import type { ShelfDeps as Deps } from './deps'

const unavailableMetadata = {
  siteSettings: createMemorySiteSettings(),
  mediaSourcesRepo: { findEnabled: async () => null },
  metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tmdb', providers: async () => ['tmdb'] },
  itemCards: memoryItemCards(),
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
      itemCards: memoryItemCards(),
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

  it('names the title and its logo from its item, reading no source', async () => {
    const summary = vi.fn()
    const deps = {
      userSettings: createMemoryUserSettings(),
      ...unavailableMetadata,
      itemCards: memoryItemCards([
        { kind: 'tv', id: 95396, title: '人生切割术', logoUrl: 'https://image.tmdb.org/t/p/w500/severance-zh.png' },
      ]),
      playStateRepo: {
        listInProgress: async () => [
          record({ kind: 'episode', tmdbId: 95396, seasonNumber: 1, episodeNumber: 3, episodeTitle: '永恒' }),
        ],
      },
      mediaProvider: { summary },
    } as unknown as Deps
    const { items } = await listContinueWatching(deps, 'user-1', 12)
    expect(items).toMatchObject([
      { title: '人生切割术', episodeTitle: '永恒', logoUrl: expect.stringContaining('severance-zh') },
    ])
    expect(summary).not.toHaveBeenCalled()
  })
})
