import type { ComposedMusicSearch, MetadataReadOptions } from '@server/modules/metadata'
import { resolveMusicTargets } from '@server/modules/metadata'
import type { Deps } from './deps'

export function musicSearch(deps: Deps, options?: MetadataReadOptions, limit?: number): ComposedMusicSearch {
  if (deps.composedMusicSearch) {
    const search = deps.composedMusicSearch
    return {
      albums: (input) => search.albums(input, options),
      artists: (q) => search.artists(q, options),
      songs: (q) => search.songs(q, options),
    }
  }
  const settings: [limit?: number, options?: MetadataReadOptions] =
    limit === undefined && options === undefined ? [] : [limit, options]
  let targets: ReturnType<typeof resolveMusicTargets> | undefined
  const readTargets = () => (targets ??= resolveMusicTargets(deps, options))
  return {
    albums: async (input) => deps.musicProvider.search(await readTargets(), input, ...settings),
    artists: async (q) => deps.musicProvider.searchArtists(await readTargets(), q, ...settings),
    songs: async (q) => deps.musicProvider.searchSongs(await readTargets(), q, ...settings),
  }
}
