import { createMemoryUserSettings } from '@server/modules/identity'
import { type CatalogKey, type MarkedWork, movieKey } from '@server/modules/library'
import { createMemorySiteSettings } from '@server/modules/platform'
import { catalogItemId, memoryCatalog, memoryMemberState } from '@server/test-support/memory-music'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { deleteLibraryState, listLibrary, saveLibraryState, setWatchedState } from './library'
import { bookKind, musicKind } from './media-kinds'
import { memoryTitleSummaries } from './testing/title-summaries'

const ALBUM = 'musicbrainz:release-group:89ad4ac3-39f7-470e-963a-56509c546377'
const BOOK = 'isbn:book:9780140328721'

function work(input: Partial<MarkedWork> & Pick<MarkedWork, 'itemId' | 'type' | 'mediaKey'>): MarkedWork {
  return {
    title: input.mediaKey,
    year: null,
    posterPath: null,
    tmdbId: null,
    creators: [],
    held: false,
    favoritedAt: null,
    playedAt: null,
    updatedAt: 0,
    ...input,
  }
}

describe('library pages', () => {
  it('lists a saved book with its own card, without resolving a metadata source', async () => {
    const itemId = 'book-item'
    const memberState = memoryMemberState([
      work({ itemId, type: 'Book', mediaKey: BOOK, title: 'Matilda', creators: ['Roald Dahl'], year: 1988 }),
    ])
    memberState.mark('member', itemId, { favoritedAt: Date.parse('2026-12-01T00:00:00.000Z') })
    const findEnabled = vi.fn(async () => null)
    const deps = {
      memberStateRepo: memberState.repo,
      mediaSourcesRepo: { findEnabled },
      readingCardsRepo: { list: async () => [] },
      defer: () => {},
    } as unknown as Deps

    await expect(listLibrary(deps, 'member', { kind: 'book', page: 1, pageSize: 100 })).resolves.toMatchObject({
      items: [
        {
          kind: 'book',
          mediaKey: BOOK,
          libraryItemId: itemId,
          title: 'Matilda',
          creators: ['Roald Dahl'],
          releaseYear: '1988',
          savedAt: '2026-12-01T00:00:00.000Z',
          held: false,
        },
      ],
      totalResults: 1,
      totalPages: 1,
    })
    expect(findEnabled).not.toHaveBeenCalled()
  })

  it('resolves the TMDB source in the requested language for a film page and preserves a missing film', async () => {
    const findEnabled = vi.fn(async () => null)
    const summary = vi.fn(async () => {
      throw new Error('Title unavailable')
    })
    const itemId = catalogItemId(movieKey(42))
    const memberState = memoryMemberState([
      work({ itemId, type: 'Movie', mediaKey: 'tmdb:movie:42', title: '42', tmdbId: 42 }),
    ])
    memberState.mark('user-1', itemId, { favoritedAt: Date.parse('2026-12-01T00:00:00.000Z') })
    const deps = {
      userSettings: createMemoryUserSettings(),
      mediaSourcesRepo: { findEnabled },
      metadataCloud: { baseUrl: () => 'https://metadata.airkino.test/v1/tmdb', providers: async () => ['tmdb'] },
      memberStateRepo: memberState.repo,
      siteSettings: createMemorySiteSettings(),
      titleSummariesRepo: memoryTitleSummaries(),
      mediaProvider: { summary },
    } as unknown as Deps

    await expect(
      listLibrary(deps, 'user-1', { kind: 'movie', status: 'all', page: 1, pageSize: 20, language: 'zh-CN' }),
    ).resolves.toMatchObject({
      items: [{ mediaKey: 'tmdb:movie:42', title: '42', posterUrl: null }],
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

  it('saves a book as a Favourite on its item, made from the card its page read', async () => {
    const { deps, memberState, described } = markDeps()

    const state = await saveLibraryState(deps, 'user-1', { kind: 'book', mediaKey: BOOK }, '2026-12-01T00:00:00.000Z', {
      readingPreview: { title: 'Matilda', coverUrl: null },
      fillReadingCard: false,
    })

    expect(state).toMatchObject({ mediaKey: BOOK, kind: 'book', tmdbId: null, savedAt: '2026-12-01T00:00:00.000Z' })
    expect(described.at(-1)?.items.at(-1)).toMatchObject({ card: { title: 'Matilda' } })
    const itemId = catalogItemId(bookKind.itemKey(BOOK) as CatalogKey)
    expect(memberState.marks.get('user-1')?.get(itemId)).toMatchObject({
      favoritedAt: Date.parse('2026-12-01T00:00:00.000Z'),
      playedAt: null,
    })
  })

  it('keeps the TMDB id of a film saved by its media key, and the first save time', async () => {
    const { deps, memberState } = markDeps([movieKey(550)])

    const first = await saveLibraryState(deps, 'user-1', { kind: 'movie', mediaKey: 'tmdb:movie:550' }, undefined, {
      prefetch: false,
    })
    const again = await saveLibraryState(deps, 'user-1', { kind: 'movie', mediaKey: 'tmdb:movie:550' }, undefined, {
      prefetch: false,
    })

    expect(first).toMatchObject({ mediaKey: 'tmdb:movie:550', kind: 'movie', tmdbId: 550 })
    expect(again.savedAt).toBe(first.savedAt)
    expect(memberState.marks.get('user-1')?.size).toBe(1)
  })

  it('unsaves an album by media key, and has nothing to remove for an album never marked', async () => {
    const albumKey = musicKind.itemKey(ALBUM) as CatalogKey
    const { deps, memberState } = markDeps([albumKey])
    memberState.mark('user-1', catalogItemId(albumKey), { favoritedAt: 1 })

    await expect(deleteLibraryState(deps, 'user-1', { kind: 'music', mediaKey: ALBUM })).resolves.toBe(true)
    expect(memberState.marks.get('user-1')?.get(catalogItemId(albumKey))?.favoritedAt).toBeNull()
    await expect(
      deleteLibraryState(deps, 'user-1', {
        kind: 'music',
        mediaKey: 'musicbrainz:release-group:00000000-0000-4000-8000-000000000000',
      }),
    ).resolves.toBe(false)
  })
})

function emptyDeps(): Deps {
  return {} as never as Deps
}

/** A member's marks over a memory catalog, which knows the keys given. */
function markDeps(known: CatalogKey[] = []) {
  const { catalog, described } = memoryCatalog(known)
  const memberState = memoryMemberState()
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tmdb', providers: async () => ['tmdb'] },
    libraryCatalog: catalog,
    memberStateRepo: memberState.repo,
    playStateRepo: memberState.playStates,
  } as unknown as Deps
  return { deps, memberState, described }
}
