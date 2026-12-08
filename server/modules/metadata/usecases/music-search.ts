import type { ComposedMusicSearch, MetadataReadOptions } from '../ports'
import { addonSources } from './addon-state'
import { bookListResults } from './books'
import type { Deps } from './deps'

export function musicSearch(deps: Deps, options?: MetadataReadOptions): ComposedMusicSearch {
  const search = deps.composedMusicSearch
  if (!search) throw new Error('Music search requires the composed AirMeta search.')
  return {
    albums: (input) => search.albums(input, options),
    artists: (q) => search.artists(q, options),
    songs: (q) => search.songs(q, options),
  }
}

export async function multiSearch(
  deps: Deps,
  input: { q: string; pageSize: number; language?: string },
  options?: MetadataReadOptions,
) {
  const search = deps.composedMultiSearch
  if (!search) throw new Error('Multi search requires the composed AirMeta search.')
  const douban = await addonSources(deps, 'doubanbook', options)
  const result = await search.search(
    {
      ...input,
      exclude: douban ? undefined : ['douban'],
    },
    options,
  )
  return {
    albums: result.albums,
    artists: result.artists,
    songs: result.songs,
    books: {
      items: bookListResults(result.books.items, Boolean(douban)),
      degraded: result.books.degraded,
    },
    degraded: result.degraded,
  }
}
