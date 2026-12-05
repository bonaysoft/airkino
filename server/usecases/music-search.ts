import type { MusicArtistSearchItem, MusicSongSearchItem } from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import {
  type MetadataReadOptions,
  type MusicProvider,
  MusicProviderError,
  type MusicSearchInput,
  type MusicSearchPage,
  type MusicSearchResults,
  type MusicSourceTargets,
} from './ports'

interface ComposedMusicSearch {
  albums(input: MusicSearchInput, options?: MetadataReadOptions): Promise<MusicSearchPage>
  artists(q: string, options?: MetadataReadOptions): Promise<MusicSearchResults<MusicArtistSearchItem>>
  songs(q: string, options?: MetadataReadOptions): Promise<MusicSearchResults<MusicSongSearchItem>>
}

export function withComposedMusicSearch(
  provider: MusicProvider,
  search: ComposedMusicSearch,
  deps: Pick<Deps, 'metadataCloud' | 'metadataSettingsRepo'>,
  managedMusicBrainzUrl: string | undefined,
): MusicProvider {
  async function read<T>(
    targets: MusicSourceTargets,
    options: MetadataReadOptions | undefined,
    load: () => Promise<T>,
    custom: () => Promise<T>,
  ) {
    if (targets.musicbrainz.baseUrl !== managedMusicBrainzUrl) return custom()
    if (!(await addonSources(deps, 'deezer', options))) {
      throw new MusicProviderError('Composed music search is unavailable.', 503, 'MUSIC_SEARCH_UNAVAILABLE')
    }
    return load()
  }

  return {
    ...provider,
    search: (targets, input, limit, options) =>
      read(
        targets,
        options,
        () => search.albums(input, options),
        () => provider.search(targets, input, limit, options),
      ),
    searchArtists: (targets, q, limit, options) =>
      read(
        targets,
        options,
        () => search.artists(q, options),
        () => provider.searchArtists(targets, q, limit, options),
      ),
    searchSongs: (targets, q, limit, options) =>
      read(
        targets,
        options,
        () => search.songs(q, options),
        () => provider.searchSongs(targets, q, limit, options),
      ),
  }
}
