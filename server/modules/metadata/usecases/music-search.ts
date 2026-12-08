import type { ComposedMusicSearch, MetadataReadOptions } from '../ports'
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
