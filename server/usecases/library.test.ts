import { createMemoryUserSettings } from '@server/modules/identity'
import { createMemorySiteSettings } from '@server/modules/platform'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { deleteLibraryState, listLibrary, saveLibraryState, setWatchedState } from './library'
import type { LibraryRecord } from './ports'
import { memoryTitleSummaries } from './testing/title-summaries'

describe('library pages', () => {
  it('returns an empty book page without resolving a metadata source', async () => {
    await expect(listLibrary(emptyDeps(), 'member', { kind: 'book', page: 1, pageSize: 100 })).resolves.toEqual({
      items: [],
      page: 1,
      pageSize: 100,
      totalResults: 0,
      totalPages: 1,
    })
  })

  it('resolves the TMDB source in the requested language for a film page and preserves a missing film', async () => {
    const findEnabled = vi.fn(async () => null)
    const summary = vi.fn(async () => {
      throw new Error('Title unavailable')
    })
    const mark: LibraryRecord = {
      id: 'saved',
      userId: 'user-1',
      mediaKey: 'tmdb:movie:42',
      kind: 'movie',
      tmdbId: 42,
      savedAt: '2026-12-01T00:00:00.000Z',
      watchedAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }
    const deps = {
      userSettings: createMemoryUserSettings(),
      mediaSourcesRepo: { findEnabled },
      metadataCloud: { baseUrl: () => 'https://metadata.airkino.test/v1/tmdb', providers: async () => ['tmdb'] },
      libraryRepo: { listPage: async () => ({ rows: [mark], total: 1 }) },
      playStateRepo: { listTitleMarks: async () => [] },
      siteSettings: createMemorySiteSettings(),
      titleSummariesRepo: memoryTitleSummaries(),
      mediaProvider: { summary },
    } as unknown as Deps

    await expect(
      listLibrary(deps, 'user-1', { kind: 'movie', status: 'all', page: 1, pageSize: 20, language: 'zh-CN' }),
    ).resolves.toMatchObject({
      items: [{ mediaKey: mark.mediaKey, title: '42', posterUrl: null }],
      page: 1,
      pageSize: 20,
      totalResults: 1,
      totalPages: 1,
    })
    expect(findEnabled).toHaveBeenCalledWith('tmdb')
    expect(summary).toHaveBeenCalledWith(expect.objectContaining({ language: 'zh-CN' }), 'movie', 42)
  })
})

describe('library resource state identity', () => {
  it('rejects malformed media keys at the state boundary', async () => {
    await expect(saveLibraryState(emptyDeps(), 'user-1', { kind: 'book', mediaKey: 'not-a-key' })).rejects.toThrow(
      'Invalid library media key',
    )
  })

  it('rejects media keys that do not match the supplied library kind', async () => {
    await expect(
      setWatchedState(emptyDeps(), 'user-1', { kind: 'book', mediaKey: 'tmdb:movie:550' }, true),
    ).rejects.toThrow('Library kind does not match media key')
  })

  it('saves generic book state without tmdb compatibility data', async () => {
    const deps = createInsertOnlyLibraryDeps()

    await saveLibraryState(deps, 'user-1', { kind: 'book', mediaKey: 'isbn:book:9780140328721' })

    expect(deps.inserted).toMatchObject([
      {
        userId: 'user-1',
        mediaKey: 'isbn:book:9780140328721',
        kind: 'book',
        tmdbId: null,
      },
    ])
  })

  it('preserves tmdb compatibility data for raw tmdb state input', async () => {
    const deps = createInsertOnlyLibraryDeps()

    await saveLibraryState(deps, 'user-1', { kind: 'movie', mediaKey: 'tmdb:movie:550' })

    expect(deps.inserted).toMatchObject([
      {
        userId: 'user-1',
        mediaKey: 'tmdb:movie:550',
        kind: 'movie',
        tmdbId: 550,
      },
    ])
  })

  it('deletes generic resource state by media key', async () => {
    const deps = createDeleteOnlyLibraryDeps()

    const deleted = await deleteLibraryState(deps, 'user-1', {
      kind: 'music',
      mediaKey: 'musicbrainz:release-group:89ad4ac3-39f7-470e-963a-56509c546377',
    })

    expect(deleted).toBe(true)
    expect(deps.deletedKeys).toEqual(['musicbrainz:release-group:89ad4ac3-39f7-470e-963a-56509c546377'])
  })
})

function emptyDeps(): Deps {
  return {} as never as Deps
}

function createInsertOnlyLibraryDeps(): Deps & { inserted: LibraryRecord[] } {
  const inserted: LibraryRecord[] = []
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    inserted,
    libraryRepo: {
      get: async () => null,
      insert: async (record: LibraryRecord) => {
        inserted.push(record)
      },
    },
    playStateRepo: { listTitleItemIds: async () => [] },
  }

  return deps as never as Deps & { inserted: LibraryRecord[] }
}

function createDeleteOnlyLibraryDeps(): Deps & { deletedKeys: string[] } {
  const deletedKeys: string[] = []
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    deletedKeys,
    libraryRepo: {
      get: async () => null,
      delete: async (_userId: string, mediaKey: string) => {
        deletedKeys.push(mediaKey)
        return true
      },
    },
  }

  return deps as never as Deps & { deletedKeys: string[] }
}
