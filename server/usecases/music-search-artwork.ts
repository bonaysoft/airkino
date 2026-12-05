import type {
  MusicArtistSearchItem,
  MusicCoverArt,
  MusicSearchItem,
  MusicSongSearchItem,
  ResourcePage,
} from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import type { AlbumArtworkQuery, MetadataReadOptions, MusicArtwork, MusicArtworkProvider, MusicProvider } from './ports'

type MusicArtworkDeps = Pick<Deps, 'metadataCloud' | 'metadataSettingsRepo' | 'instanceSettingsRepo'> & {
  musicArtwork: MusicArtworkProvider
}

async function findArtwork<Q extends { key: string }>(
  deps: MusicArtworkDeps,
  queries: Q[],
  options: MetadataReadOptions | undefined,
  lookup: (queries: Q[]) => Promise<(MusicArtwork | null | undefined)[]>,
): Promise<Map<string, MusicArtwork>> {
  const found = new Map<string, MusicArtwork>()
  if (queries.length === 0 || (await metadataCooldownUntil(deps, Date.now())) !== null) return found
  if (!(await addonSources(deps, 'deezer', options))) return found
  const unique = [...new Map(queries.map((query) => [query.key, query])).values()]
  try {
    const answers = await lookup(unique)
    unique.forEach((query, index) => {
      const answer = answers[index]
      if (answer) found.set(query.key, answer)
    })
  } catch (error) {
    if (!(await noteMetadataBusy(deps, error, Date.now())) && !options?.signal?.aborted) {
      console.warn(`Music search artwork could not be read: ${String(error)}`)
    }
  }
  return found
}

function findAlbumArtwork(
  deps: MusicArtworkDeps,
  queries: AlbumArtworkQuery[],
  singleBatch: boolean,
  options?: MetadataReadOptions,
) {
  return findArtwork(deps, queries, options, (items) =>
    deps.musicArtwork.albumCovers(items, { ...options, singleBatch }),
  )
}

/** A cover with Deezer's art in front, the Cover Art Archive's kept for the back. */
export function withDeezerCover(coverArt: MusicCoverArt, artwork: MusicArtwork | undefined): MusicCoverArt {
  return artwork ? { ...coverArt, frontUrl: artwork.imageUrl, frontThumbnailUrl: artwork.thumbnailUrl } : coverArt
}

/** What a catalogue item's cover is looked for under. */
function itemQuery(item: MusicSearchItem): AlbumArtworkQuery | null {
  if (item.resourceType === 'recording') {
    if (!item.albumTitle || !item.releaseMbid) return null
    return { key: `musicbrainz:release:${item.releaseMbid}`, title: item.albumTitle, artist: item.artist }
  }
  return { key: item.mediaKey, title: item.title, artist: item.artist }
}

async function withCovers<T extends MusicSearchItem>(
  deps: MusicArtworkDeps,
  items: T[],
  limit?: number,
  options?: MetadataReadOptions,
): Promise<T[]> {
  const queries = items.slice(0, limit).map(itemQuery)
  const artwork = await findAlbumArtwork(
    deps,
    queries.filter((query): query is AlbumArtworkQuery => query !== null),
    limit !== undefined,
    options,
  )
  if (artwork.size === 0) return items
  return items.map((item, index) => {
    const key = queries[index]?.key
    return key ? { ...item, coverArt: withDeezerCover(item.coverArt, artwork.get(key)) } : item
  })
}

async function pageWithCovers<T extends MusicSearchItem>(
  deps: MusicArtworkDeps,
  page: ResourcePage<T>,
  limit?: number,
  options?: MetadataReadOptions,
): Promise<ResourcePage<T>> {
  return { ...page, results: await withCovers(deps, page.results, limit, options) }
}

/**
 * What a photo looked up by name alone is found under. A search result has no Deezer ids, and the
 * name's answer must not stand in for the artist page's, which reads the ids MusicBrainz links.
 */
const artistNameKey = (name: string) => `deezer:artist-name:${name.trim().toLowerCase()}`

/** Found artists with their Deezer photos looked up by name in one batch. */
async function withArtistPhotos(
  deps: MusicArtworkDeps,
  artists: MusicArtistSearchItem[],
  limit?: number,
  options?: MetadataReadOptions,
) {
  const queries = artists.slice(0, limit).map((artist) => ({
    key: artistNameKey(artist.name),
    name: artist.name,
  }))
  const photos = await findArtwork(deps, queries, options, (items) => deps.musicArtwork.artistPhotos(items, options))
  return artists.map((artist, index) => {
    if (limit !== undefined && index >= limit) return artist
    const photo = photos.get(artistNameKey(artist.name))
    return photo ? { ...artist, photoUrl: photo.thumbnailUrl } : artist
  })
}

/** Found songs with their album's Deezer cover in front of the Cover Art Archive's, in one batch. */
async function withSongCovers(
  deps: MusicArtworkDeps,
  songs: MusicSongSearchItem[],
  limit?: number,
  options?: MetadataReadOptions,
) {
  const queries = songs
    .slice(0, limit)
    .flatMap((song): AlbumArtworkQuery[] =>
      song.album ? [{ key: song.album.mediaKey, title: song.album.title, artist: song.artists[0] ?? null }] : [],
    )
  const covers = await findAlbumArtwork(deps, queries, limit !== undefined, options)
  return songs.map((song, index) => {
    if (limit !== undefined && index >= limit) return song
    const cover = song.album && covers.get(song.album.mediaKey)
    return cover ? { ...song, coverUrl: cover.thumbnailUrl } : song
  })
}

export function withMusicSearchArtwork(provider: MusicProvider, deps: MusicArtworkDeps): MusicProvider {
  return {
    ...provider,
    search: async (source, input, limit, options) =>
      pageWithCovers(deps, await provider.search(source, input), limit, options),
    searchArtists: async (source, query, limit, options) =>
      withArtistPhotos(deps, await provider.searchArtists(source, query), limit, options),
    searchSongs: async (source, query, limit, options) =>
      withSongCovers(deps, await provider.searchSongs(source, query), limit, options),
    discover: async (source, input) => pageWithCovers(deps, await provider.discover(source, input)),
  }
}
