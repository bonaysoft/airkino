import type {
  MusicAlbumSearchItem,
  MusicArtistSearchItem,
  MusicCoverArt,
  MusicSearchItem,
  MusicSongSearchItem,
  ResourcePage,
} from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import type { AlbumArtworkQuery, ArtistArtworkQuery, MusicArtwork, MusicArtworkProvider, MusicProvider } from './ports'

// One page asks Deezer, through AirMeta, about at most this many albums or artists, so one page
// never spends the client's whole AirMeta budget (300 reads a minute; an album takes up to two).
// AirMeta keeps Deezer's answers, so Airkino keeps no copy of its own.
export const MAX_LOOKUPS = 48

export type MusicArtworkDeps = Partial<Pick<Deps, 'metadataCloud' | 'musicArtwork'>>

/** The Deezer covers of these albums, by key, asked through AirMeta when it lists Deezer. */
export function findAlbumArtwork(
  deps: MusicArtworkDeps,
  albums: AlbumArtworkQuery[],
): Promise<Map<string, MusicArtwork>> {
  return findArtwork(deps, albums, (provider, queries) => provider.albumCovers(queries))
}

/** The Deezer photos of these artists, by key, likewise. */
export function findArtistArtwork(
  deps: MusicArtworkDeps,
  artists: ArtistArtworkQuery[],
): Promise<Map<string, MusicArtwork>> {
  return findArtwork(deps, artists, (provider, queries) => provider.artistPhotos(queries))
}

async function findArtwork<Q extends { key: string }>(
  deps: MusicArtworkDeps,
  queries: Q[],
  lookup: (provider: MusicArtworkProvider, queries: Q[]) => Promise<(MusicArtwork | null | undefined)[]>,
): Promise<Map<string, MusicArtwork>> {
  const found = new Map<string, MusicArtwork>()
  const ask = [...new Map(queries.map((query) => [query.key, query])).values()].slice(0, MAX_LOOKUPS)
  if (ask.length === 0 || !deps.musicArtwork || !(await addonSources(deps, 'deezer'))) return found
  try {
    const answers = await lookup(deps.musicArtwork, ask)
    ask.forEach((query, index) => {
      const answer = answers[index]
      if (answer) found.set(query.key, answer)
    })
  } catch (error) {
    console.warn(`Music artwork could not be looked up: ${String(error)}`)
  }
  return found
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

async function withCovers<T extends MusicSearchItem>(deps: MusicArtworkDeps, items: T[]): Promise<T[]> {
  const queries = items.map(itemQuery)
  const artwork = await findAlbumArtwork(
    deps,
    queries.filter((query): query is AlbumArtworkQuery => query !== null),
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
): Promise<ResourcePage<T>> {
  return { ...page, results: await withCovers(deps, page.results) }
}

/**
 * What a photo looked up by name alone is found under. A search result has no Deezer ids, and the
 * name's answer must not stand in for the artist page's, which reads the ids MusicBrainz links.
 */
const artistNameKey = (name: string) => `deezer:artist-name:${name.trim().toLowerCase()}`

/** Found artists with their Deezer photos, looked up by name in one batch. */
async function withArtistPhotos(deps: MusicArtworkDeps, artists: MusicArtistSearchItem[]) {
  const photos = await findArtistArtwork(
    deps,
    artists.map((artist) => ({ key: artistNameKey(artist.name), name: artist.name })),
  )
  return artists.map((artist) => {
    const photo = photos.get(artistNameKey(artist.name))
    return photo ? { ...artist, photoUrl: photo.thumbnailUrl } : artist
  })
}

/** Found songs with their album's Deezer cover in front of the Cover Art Archive's, in one batch. */
async function withSongCovers(deps: MusicArtworkDeps, songs: MusicSongSearchItem[]) {
  const queries = songs.flatMap((song): AlbumArtworkQuery[] =>
    song.album ? [{ key: song.album.mediaKey, title: song.album.title, artist: song.artists[0] ?? null }] : [],
  )
  const covers = await findAlbumArtwork(deps, queries)
  return songs.map((song) => {
    const cover = song.album && covers.get(song.album.mediaKey)
    return cover ? { ...song, coverUrl: cover.thumbnailUrl } : song
  })
}

/**
 * The music catalogue with Deezer's official covers in front of the Cover Art Archive's, on every
 * album it returns: search, discovery, an album, and an artist's albums. An album Deezer does
 * not have keeps its Cover Art Archive cover. Found artists get their Deezer photo, and found songs
 * the cover of the album they are filed under, by the same rules.
 */
export function withMusicArtwork(provider: MusicProvider, deps: MusicArtworkDeps): MusicProvider {
  return {
    ...provider,
    search: async (source, input) => pageWithCovers(deps, await provider.search(source, input)),
    searchArtists: async (source, query) => withArtistPhotos(deps, await provider.searchArtists(source, query)),
    searchSongs: async (source, query) => withSongCovers(deps, await provider.searchSongs(source, query)),
    discover: async (source, input) => pageWithCovers(deps, await provider.discover(source, input)),
    async details(source, mediaKey) {
      const album = await provider.details(source, mediaKey)
      return (await withCovers(deps, [album]))[0] ?? album
    },
    async artist(source, mediaKey) {
      const artist = await provider.artist(source, mediaKey)
      return { ...artist, albums: await withCovers<MusicAlbumSearchItem>(deps, artist.albums) }
    },
  }
}
