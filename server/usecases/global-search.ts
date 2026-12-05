import type { Viewer } from '@server/domain/availability'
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
import { searchBooks } from './books'
import type { Deps } from './deps'
import { resolveMusicTargets, resolveSourceTarget } from './media-sources'
import { addonRecords } from './metadata-addon-state'
import { searchNovels } from './novels'
import type { MetadataReadOptions } from './ports'

/** Starts only the requested catalogs. Related catalogs share target and provider reads. */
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
  let music: ReturnType<typeof resolveMusicTargets> | undefined
  const screenTarget = () =>
    (screen ??= resolveSourceTarget(deps, 'tmdb', { userId: viewer.userId, language }, options))
  const musicTargets = () => (music ??= resolveMusicTargets(deps, options))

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
      const { results, degraded } = await deps.musicProvider.search(
        await musicTargets(),
        { q, page: 1, pageSize: SEARCH_PAGE_SIZE, releaseType: 'album' },
        enrichmentLimit,
        options,
      )
      return { ...result('music', results), degraded }
    },
    artists: async () => {
      const { items, degraded } = await deps.musicProvider.searchArtists(
        await musicTargets(),
        q,
        enrichmentLimit,
        options,
      )
      return { ...result('artists', items), degraded }
    },
    songs: async () => {
      const { items, degraded } = await deps.musicProvider.searchSongs(
        await musicTargets(),
        q,
        enrichmentLimit,
        options,
      )
      return { ...result('songs', items), degraded }
    },
    books: async () => result('books', (await searchBooks(deps, q, 1, SEARCH_PAGE_SIZE, options, language)).results),
    novels: async () => {
      const enabled = (await addonRecords(deps)).get('daosearch')?.enabled
      return result('novels', enabled ? await searchNovels(deps, q, language, options) : [])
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
