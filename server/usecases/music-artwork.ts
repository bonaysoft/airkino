import { parseMusicBrainzArtistKey } from '@shared/media-key'
import type {
  MusicAlbumSearchItem,
  MusicArtistSearchItem,
  MusicCoverArt,
  MusicSearchItem,
  MusicSongSearchItem,
  ResourcePage,
} from '@shared/types'
import type { Deps } from './deps'
import { addonSources, enabledAddons } from './metadata-addon-state'
import type {
  AlbumArtworkQuery,
  ArtistArtworkQuery,
  MetadataReadOptions,
  MusicArtwork,
  MusicArtworkProvider,
  MusicProvider,
} from './ports'

// AirMeta keeps Deezer's answers and charges a client's budget only for the reads it has not kept,
// so a page asks about every album or artist on it and Airkino keeps no copy of its own. A read
// AirMeta refuses leaves that item on its Cover Art Archive cover until a later page asks again.

export type MusicArtworkDeps = Partial<
  Pick<Deps, 'metadataCloud' | 'musicArtwork' | 'metadataSettingsRepo' | 'metadataAddons'>
>

/** At most this many artists on one page are looked for on fanart.tv, one read each. */
const MAX_FANART_PHOTOS = 10

/** The Deezer covers of these albums, by key, asked through AirMeta when it lists Deezer. */
export function findAlbumArtwork(
  deps: MusicArtworkDeps,
  albums: AlbumArtworkQuery[],
  singleBatch = false,
  options?: MetadataReadOptions,
): Promise<Map<string, MusicArtwork>> {
  return findArtwork(
    deps,
    albums,
    (provider, queries) =>
      singleBatch || options
        ? provider.albumCovers(queries, { ...options, singleBatch })
        : provider.albumCovers(queries),
    options,
  )
}

/** The Deezer photos of these artists, by key, likewise. */
export function findArtistArtwork(
  deps: MusicArtworkDeps,
  artists: ArtistArtworkQuery[],
  options?: MetadataReadOptions,
): Promise<Map<string, MusicArtwork>> {
  return findArtwork(
    deps,
    artists,
    (provider, queries) => (options ? provider.artistPhotos(queries, options) : provider.artistPhotos(queries)),
    options,
  )
}

/** An artist whose photo is looked for, with their MusicBrainz id for fanart.tv. */
export interface ArtistPhotoQuery extends ArtistArtworkQuery {
  mbid?: string | null
}

/**
 * Every artist's photo, by key, by one rule wherever an artist is shown: Deezer's, and fanart.tv's
 * most liked `artistthumb` only for an artist Deezer has no photo of (no artist, or only its
 * placeholder), while fanart.tv is on.
 */
export async function findArtistPhotos(
  deps: MusicArtworkDeps,
  artists: ArtistPhotoQuery[],
): Promise<Map<string, MusicArtwork>> {
  const photos = await findArtistArtwork(deps, artists)
  const missing = artists.flatMap((artist) =>
    artist.mbid && !photos.has(artist.key) ? [{ key: artist.key, mbid: artist.mbid }] : [],
  )
  for (const [key, photo] of await findFanartArtistPhotos(deps, missing)) photos.set(key, photo)
  return photos
}

/** fanart.tv's photo of each artist, by key, while fanart.tv is on; what it cannot answer is left out. */
export async function findFanartArtistPhotos(
  deps: MusicArtworkDeps,
  artists: { key: string; mbid: string }[],
): Promise<Map<string, MusicArtwork>> {
  const found = new Map<string, MusicArtwork>()
  const ask = [...new Map(artists.map((artist) => [artist.key, artist])).values()].slice(0, MAX_FANART_PHOTOS)
  const addons = deps.metadataAddons
  if (ask.length === 0 || !addons || !deps.metadataSettingsRepo) return found
  const fanart = await enabledAddons(deps)
    .then((enabled) => enabled.targets.fanart ?? null)
    .catch(() => null)
  if (!fanart) return found
  await Promise.all(
    ask.map(async (artist) => {
      const art = await addons.fanartArtist(fanart, artist.mbid).catch(() => null)
      if (art?.photoUrl) found.set(artist.key, { imageUrl: art.photoUrl, thumbnailUrl: art.photoUrl })
    }),
  )
  return found
}

async function findArtwork<Q extends { key: string }>(
  deps: MusicArtworkDeps,
  queries: Q[],
  lookup: (provider: MusicArtworkProvider, queries: Q[]) => Promise<(MusicArtwork | null | undefined)[]>,
  options?: MetadataReadOptions,
): Promise<Map<string, MusicArtwork>> {
  const found = new Map<string, MusicArtwork>()
  const ask = [...new Map(queries.map((query) => [query.key, query])).values()]
  if (ask.length === 0 || !deps.musicArtwork || !(await addonSources(deps, 'deezer', options))) return found
  try {
    const answers = await lookup(deps.musicArtwork, ask)
    ask.forEach((query, index) => {
      const answer = answers[index]
      if (answer) found.set(query.key, answer)
    })
  } catch (error) {
    if (!options?.signal?.aborted) console.warn(`Music artwork could not be looked up: ${String(error)}`)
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

/** Found artists with their photos, Deezer's looked up by name in one batch, else fanart.tv's. */
async function withArtistPhotos(
  deps: MusicArtworkDeps,
  artists: MusicArtistSearchItem[],
  limit?: number,
  options?: MetadataReadOptions,
) {
  const queries = artists.slice(0, limit).map((artist) => ({
    key: artistNameKey(artist.name),
    name: artist.name,
    mbid: parseMusicBrainzArtistKey(artist.mediaKey),
  }))
  // The palette resolves artwork with a single batch. Artist pages can read fanart.tv separately.
  const photos = await (limit === undefined
    ? findArtistPhotos(deps, queries)
    : findArtistArtwork(deps, queries, options))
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

/**
 * The music catalogue with Deezer's official covers in front of the Cover Art Archive's, on every
 * album it returns: search, discovery, an album, and an artist's albums. An album Deezer does
 * not have keeps its Cover Art Archive cover. Found artists get their photo (Deezer's, else fanart.tv's), and found songs
 * the cover of the album they are filed under, by the same rules.
 */
export function withMusicArtwork(provider: MusicProvider, deps: MusicArtworkDeps): MusicProvider {
  return {
    ...provider,
    search: async (source, input, limit, options) =>
      pageWithCovers(deps, await provider.search(source, input), limit, options),
    searchArtists: async (source, query, limit, options) =>
      withArtistPhotos(deps, await provider.searchArtists(source, query), limit, options),
    searchSongs: async (source, query, limit, options) =>
      withSongCovers(deps, await provider.searchSongs(source, query), limit, options),
    discover: async (source, input) => pageWithCovers(deps, await provider.discover(source, input)),
    async details(source, mediaKey) {
      const album = await provider.details(source, mediaKey)
      return (await withCovers(deps, [album]))[0] ?? album
    },
    async album(source, mediaKey) {
      const album = await provider.album(source, mediaKey)
      return (await withCovers(deps, [album]))[0] ?? album
    },
    async artist(source, mediaKey) {
      const artist = await provider.artist(source, mediaKey)
      return { ...artist, albums: await withCovers<MusicAlbumSearchItem>(deps, artist.albums) }
    },
  }
}
