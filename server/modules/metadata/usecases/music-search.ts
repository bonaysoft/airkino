import type { ComposedMusicSearch, MetadataReadOptions, MusicSearchBatch } from '../ports'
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

export function musicSearchBatch(deps: Deps): MusicSearchBatch {
  const batch = deps.musicSearchBatch
  if (!batch) throw new Error('Batch music search requires the AirMeta batch reads.')
  return batch
}

export async function multiSearch(
  deps: Deps,
  input: { q: string; pageSize: number; language?: string },
  options?: MetadataReadOptions,
) {
  const search = deps.composedMultiSearch
  if (!search) throw new Error('Multi search requires the composed AirMeta search.')
  const result = await search.search(input, options)
  return {
    albums: result.albums,
    artists: result.artists,
    songs: result.songs,
    books: {
      items: bookListResults(result.books.items),
      degraded: result.books.degraded,
    },
    degraded: result.degraded,
  }
}
