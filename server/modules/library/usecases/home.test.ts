import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import { memoryItemCards } from '@server/test-support/item-cards'
import { describe, expect, it, vi } from 'vitest'
import type { IndexedTitle, MediaFileRecord } from '../ports'
import type { LibraryDeps as Deps } from './deps'
import { listRecentLibraryTitles } from './home'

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
