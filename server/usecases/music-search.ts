import type { MusicAlbumSearchItem, MusicArtistSearchItem, MusicSongSearchItem, ResourcePage } from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import {
  type MetadataReadOptions,
  type MusicProvider,
  MusicProviderError,
  type MusicSearchInput,
  type MusicSourceTargets,
} from './ports'

interface ComposedMusicSearch {
  albums(input: MusicSearchInput, options?: MetadataReadOptions): Promise<ResourcePage<MusicAlbumSearchItem>>
  artists(q: string, options?: MetadataReadOptions): Promise<MusicArtistSearchItem[]>
  songs(q: string, options?: MetadataReadOptions): Promise<MusicSongSearchItem[]>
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
  ) {
    if (targets.musicbrainz.baseUrl !== managedMusicBrainzUrl || !(await addonSources(deps, 'deezer', options))) {
      throw new MusicProviderError('Composed music search is unavailable.', 503, 'MUSIC_SEARCH_UNAVAILABLE')
    }
    return load()
  }

  return {
    ...provider,
    search: (targets, input, _limit, options) => read(targets, options, () => search.albums(input, options)),
    searchArtists: (targets, q, _limit, options) => read(targets, options, () => search.artists(q, options)),
    searchSongs: (targets, q, _limit, options) => read(targets, options, () => search.songs(q, options)),
  }
}
