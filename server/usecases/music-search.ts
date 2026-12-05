import type { MusicArtistSearchItem, MusicSongSearchItem } from '@shared/types'
import type {
  MetadataReadOptions,
  MusicProvider,
  MusicSearchInput,
  MusicSearchPage,
  MusicSearchResults,
  MusicSourceTargets,
} from './ports'

interface ComposedMusicSearch {
  albums(input: MusicSearchInput, options?: MetadataReadOptions): Promise<MusicSearchPage>
  artists(q: string, options?: MetadataReadOptions): Promise<MusicSearchResults<MusicArtistSearchItem>>
  songs(q: string, options?: MetadataReadOptions): Promise<MusicSearchResults<MusicSongSearchItem>>
}

export function withComposedMusicSearch(
  provider: MusicProvider,
  search: ComposedMusicSearch,
  managedMusicBrainzUrl: string | undefined,
): MusicProvider {
  async function read<T>(targets: MusicSourceTargets, load: () => Promise<T>, custom: () => Promise<T>) {
    if (targets.musicbrainz.baseUrl !== managedMusicBrainzUrl) return custom()
    return load()
  }

  return {
    ...provider,
    search: (targets, input, limit, options) =>
      read(
        targets,
        () => search.albums(input, options),
        () => provider.search(targets, input, limit, options),
      ),
    searchArtists: (targets, q, limit, options) =>
      read(
        targets,
        () => search.artists(q, options),
        () => provider.searchArtists(targets, q, limit, options),
      ),
    searchSongs: (targets, q, limit, options) =>
      read(
        targets,
        () => search.songs(q, options),
        () => provider.searchSongs(targets, q, limit, options),
      ),
  }
}
