import type { Viewer } from '@server/modules/acquisition'
import type { MetadataReadOptions } from '@server/modules/metadata'
import { multiSearch, musicSearch, resolveSourceTarget } from '@server/modules/metadata'
import {
  SEARCH_PAGE_SIZE,
  SEARCH_PREVIEW_LIMIT,
  type SearchGroup,
  type SearchScope,
  type SearchSuccess,
  searchGroupsFor,
} from '@shared/global-search'
import { buildTmdbMediaKey } from '@shared/media-key'
import { type AvailabilityLinks, getTitleAvailability } from './availability'
import { searchBooks } from './book-pages'
import type { Deps } from './deps'

export function startGlobalSearch(
  deps: Deps,
  input: { q: string; scope: SearchScope; language?: string },
  viewer: Viewer,
  links: AvailabilityLinks,
  options?: MetadataReadOptions,
) {
  const { q, scope, language } = input
  const enrichmentLimit = scope === 'all' ? SEARCH_PREVIEW_LIMIT : SEARCH_PAGE_SIZE
  const groups = searchGroupsFor(scope)
  let screen: ReturnType<typeof resolveSourceTarget> | undefined
  const screenTarget = () =>
    (screen ??= resolveSourceTarget(deps, 'tmdb', { userId: viewer.userId, language }, options))
  const usesMulti = scope === 'all' || scope === 'pick'
  let multi: ReturnType<typeof multiSearch> | undefined
  const multiResult = () => (multi ??= multiSearch(deps, { q, pageSize: SEARCH_PAGE_SIZE, language }, options))
  const music = () => musicSearch(deps, options)

  const searches = {
    media: async () => {
      const { results } = await deps.mediaProvider.searchPage(await screenTarget(), { query: q, page: 1 })
      options?.signal?.throwIfAborted()
      return scope === 'pick'
        ? result('media', results)
        : searchMediaRows(deps, viewer, links, results, enrichmentLimit)
    },
    people: async () => result('people', await deps.mediaProvider.searchPeople(await screenTarget(), q)),
    music: async () => {
      if (usesMulti) {
        const { albums } = await multiResult()
        return { ...result('music', albums.items), degraded: albums.degraded }
      }
      const { results, degraded } = await music().albums({
        q,
        page: 1,
        pageSize: SEARCH_PAGE_SIZE,
        releaseType: 'album',
      })
      return { ...result('music', results), degraded }
    },
    artists: async () => {
      if (usesMulti) {
        const { artists } = await multiResult()
        return { ...result('artists', artists.items), degraded: artists.degraded }
      }
      const { items, degraded } = await music().artists(q)
      return { ...result('artists', items), degraded }
    },
    songs: async () => {
      if (usesMulti) {
        const { songs } = await multiResult()
        return { ...result('songs', songs.items), degraded: songs.degraded }
      }
      const { items, degraded } = await music().songs(q)
      return { ...result('songs', items), degraded }
    },
    books: async () => {
      if (usesMulti) {
        const { books } = await multiResult()
        return { ...result('books', books.items), ...(books.degraded ? { degraded: true } : {}) }
      }
      return result('books', (await searchBooks(deps, q, 1, SEARCH_PAGE_SIZE, options, language)).results)
    },
  }

  return groups.map((group) => ({ group, answer: searches[group]() }))
}

function result<G extends SearchGroup, T>(group: G, rows: T[]) {
  return { group, count: rows.length, items: rows }
}

async function searchMediaRows(
  deps: Deps,
  viewer: Viewer,
  links: AvailabilityLinks,
  rows: Extract<SearchSuccess, { group: 'media' }>['items'],
  enrichmentLimit: number,
): Promise<Extract<SearchSuccess, { group: 'media' }>> {
  const { items, count } = result('media', rows)
  if (items.length === 0) return { group: 'media', items, count }
  const keys = items.slice(0, enrichmentLimit).map((item) => buildTmdbMediaKey(item.kind, item.id))
  const availability = await getTitleAvailability(deps, viewer, keys, links)
  const held = new Set(availability.filter((item) => item.state === 'available').map((item) => item.mediaKey))
  return {
    group: 'media',
    count,
    items: items.map((item, index) =>
      index < enrichmentLimit ? { ...item, held: held.has(buildTmdbMediaKey(item.kind, item.id)) } : item,
    ),
  }
}
