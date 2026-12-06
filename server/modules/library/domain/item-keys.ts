// How Airkino's media keys name items of the catalog (ADR 0024): every item is found by its id
// in one namespace of an outside source, and a season or an episode by its series and numbers.
import { bookAddress, bookKeyFromAddress } from '@shared/book-address'
import {
  buildMediaKey,
  buildMusicBrainzArtistKey,
  buildMusicBrainzMediaKey,
  buildTmdbMediaKey,
  parseMediaKey,
  parseMusicBrainzArtistKey,
  parseMusicBrainzMediaKey,
  parseTmdbMediaKey,
} from '@shared/media-key'
import type { BookFormat } from '@shared/types/library'

/** The id namespaces items are found by. A (provider, id) pair names at most one item. */
export const PROVIDERS = {
  tmdbMovie: 'tmdb-movie',
  tmdbTv: 'tmdb-tv',
  imdb: 'imdb',
  musicbrainzArtist: 'musicbrainz-artist',
  musicbrainzReleaseGroup: 'musicbrainz-release-group',
  /** An edition of an album, kept as a second id of the album a request named it by. */
  musicbrainzRelease: 'musicbrainz-release',
  musicbrainzRecording: 'musicbrainz-recording',
  /** A track of an album, `<release group mbid>/<disc>/<position>`: AirMeta gives no track ids. */
  musicbrainzAlbumTrack: 'musicbrainz-release-group-track',
  openLibraryWork: 'openlibrary-work',
  isbn: 'isbn',
  doubanBook: 'douban-book',
  /** A book's author a member follows, by their Open Library or Douban id. */
  openLibraryAuthor: 'openlibrary-author',
  doubanAuthor: 'douban-author',
  /**
   * A film's or series' Douban subject and Letterboxd slug, second ids AirMeta matched to its TMDB
   * id: a list read again finds the item by them without asking AirMeta.
   */
  doubanFilm: 'douban-film',
  letterboxdFilm: 'letterboxd-film',
} as const

/** The suffix of an audiobook's provider: a book and its audiobook are two items of one work. */
const AUDIOBOOK = '-audiobook'

export type CatalogItemType =
  | 'Movie'
  | 'Series'
  | 'Season'
  | 'Episode'
  | 'MusicArtist'
  | 'MusicAlbum'
  | 'Audio'
  | 'Person'
  | 'Book'
  | 'AudioBook'

export interface ExternalId {
  provider: string
  externalId: string
}

/** How an item is known outside the catalog (airfin-core's ItemKey). */
export type CatalogKey =
  | { type: Exclude<CatalogItemType, 'Season' | 'Episode'>; provider: string; externalId: string }
  | { type: 'Season'; series: ExternalId; seasonNumber: number }
  | { type: 'Episode'; series: ExternalId; seasonNumber: number; episodeNumber: number }

export function movieKey(tmdbId: number): CatalogKey {
  return { type: 'Movie', provider: PROVIDERS.tmdbMovie, externalId: String(tmdbId) }
}

export function seriesKey(tmdbId: number): CatalogKey & { type: 'Series' } {
  return { type: 'Series', provider: PROVIDERS.tmdbTv, externalId: String(tmdbId) }
}

export function episodeKey(tmdbId: number, seasonNumber: number, episodeNumber: number): CatalogKey {
  return {
    type: 'Episode',
    series: { provider: PROVIDERS.tmdbTv, externalId: String(tmdbId) },
    seasonNumber,
    episodeNumber,
  }
}

export function artistKey(mbid: string): CatalogKey {
  return { type: 'MusicArtist', provider: PROVIDERS.musicbrainzArtist, externalId: mbid }
}

/** A book's author, by their Open Library id (`OL23919A`) or their Douban id. */
export function authorKey(source: 'openlibrary' | 'douban', id: string): CatalogKey {
  return {
    type: 'Person',
    provider: source === 'openlibrary' ? PROVIDERS.openLibraryAuthor : PROVIDERS.doubanAuthor,
    externalId: id,
  }
}

export function albumKey(releaseGroupMbid: string): CatalogKey {
  return { type: 'MusicAlbum', provider: PROVIDERS.musicbrainzReleaseGroup, externalId: releaseGroupMbid }
}

/**
 * A track of an album by its disc and position; a file the album's list does not name is keyed by
 * its own title in place of a position.
 */
export function albumTrackKey(releaseGroupMbid: string, discNumber: number, position: number | string): CatalogKey {
  return {
    type: 'Audio',
    provider: PROVIDERS.musicbrainzAlbumTrack,
    externalId: `${releaseGroupMbid}/${discNumber}/${position}`,
  }
}

const BOOK_PROVIDERS: Record<string, string> = {
  openlibrary: PROVIDERS.openLibraryWork,
  isbn: PROVIDERS.isbn,
  doubanbook: PROVIDERS.doubanBook,
}

/** The item of a book's ebook (a Book) or its audiobook (an AudioBook); null for a key that is not a book's. */
export function bookKey(mediaKey: string, format: BookFormat): CatalogKey | null {
  const address = bookAddress(mediaKey)
  const parts = parseMediaKey(mediaKey)
  const provider = parts ? BOOK_PROVIDERS[parts.provider] : undefined
  if (!address || !parts || !provider || bookKeyFromAddress(address) !== mediaKey) return null
  return format === 'audiobook'
    ? { type: 'AudioBook', provider: `${provider}${AUDIOBOOK}`, externalId: parts.id }
    : { type: 'Book', provider, externalId: parts.id }
}

/** The book media key and format a Book or AudioBook item's id names; null for another provider. */
export function bookOfExternalId(id: ExternalId): { mediaKey: string; format: BookFormat } | null {
  const format: BookFormat = id.provider.endsWith(AUDIOBOOK) ? 'audiobook' : 'ebook'
  const provider = format === 'audiobook' ? id.provider.slice(0, -AUDIOBOOK.length) : id.provider
  const source = Object.entries(BOOK_PROVIDERS).find(([, value]) => value === provider)?.[0]
  if (!source) return null
  return {
    mediaKey: buildMediaKey({
      provider: source,
      resourceType: source === 'openlibrary' ? 'work' : 'book',
      id: id.externalId,
    }),
    format,
  }
}

/** Every provider a Book or AudioBook item is keyed by. */
export const BOOK_ITEM_PROVIDERS: readonly string[] = Object.values(BOOK_PROVIDERS).flatMap((provider) => [
  provider,
  `${provider}${AUDIOBOOK}`,
])

/** A music service's song, such as a Netease track a synced playlist lists. */
export function songKey(platform: string, externalId: string): CatalogKey {
  return { type: 'Audio', provider: `${platform}-track`, externalId }
}

/** A music service's album a song of it is on. */
export function songAlbumKey(platform: string, externalId: string): CatalogKey {
  return { type: 'MusicAlbum', provider: `${platform}-album`, externalId }
}

/** The platform a music service's song or album provider names; null for another provider. */
export function platformOfProvider(provider: string): string | null {
  const match = /^(.+)-(track|album)$/.exec(provider)
  return match?.[1] && !match[1].startsWith('musicbrainz') ? match[1] : null
}

/** The item types a member marks saved or watched: the work itself, never a part of it. */
export const MARKED_WORK_TYPES = ['Movie', 'Series', 'MusicAlbum', 'Book'] as const
export type MarkedWorkType = (typeof MARKED_WORK_TYPES)[number]

/** The providers whose id is a marked work's own key, which its media key is read from. */
export const WORK_KEY_PROVIDERS: Record<MarkedWorkType, readonly string[]> = {
  Movie: [PROVIDERS.tmdbMovie],
  Series: [PROVIDERS.tmdbTv],
  MusicAlbum: [PROVIDERS.musicbrainzReleaseGroup],
  Book: Object.values(BOOK_PROVIDERS),
}

/** The media key a marked work is addressed by, from the id its key gives; null for another id. */
export function workMediaKey(type: MarkedWorkType, id: ExternalId): string | null {
  if (!WORK_KEY_PROVIDERS[type].includes(id.provider)) return null
  if (type === 'Movie' || type === 'Series') {
    const tmdbId = Number(id.externalId)
    return Number.isInteger(tmdbId) ? buildTmdbMediaKey(type === 'Movie' ? 'movie' : 'tv', tmdbId) : null
  }
  if (type === 'MusicAlbum') return buildMusicBrainzMediaKey('release-group', id.externalId)
  return bookOfExternalId(id)?.mediaKey ?? null
}

/**
 * The item a work's media key names: a film, a series, an album or one of its editions, a song,
 * an artist, or a book's ebook. Null for a key that names no item.
 */
export function catalogKeyOf(mediaKey: string): CatalogKey | null {
  const tmdb = parseTmdbMediaKey(mediaKey)
  if (tmdb) return tmdb.kind === 'movie' ? movieKey(tmdb.tmdbId) : seriesKey(tmdb.tmdbId)
  const music = parseMusicBrainzMediaKey(mediaKey)
  if (music?.resourceType === 'release-group') return albumKey(music.mbid)
  if (music?.resourceType === 'release')
    return { type: 'MusicAlbum', provider: PROVIDERS.musicbrainzRelease, externalId: music.mbid }
  if (music?.resourceType === 'recording')
    return { type: 'Audio', provider: PROVIDERS.musicbrainzRecording, externalId: music.mbid }
  const artist = parseMusicBrainzArtistKey(mediaKey)
  if (artist) return artistKey(artist)
  return bookKey(mediaKey, 'ebook')
}

/**
 * The media key of the work an item is, from its own ids: a season's is its series', read by the
 * caller. Null for an item no media key names, such as an album track MusicBrainz lists no
 * recording for.
 */
export function mediaKeyOfIds(type: CatalogItemType, ids: readonly ExternalId[]): string | null {
  const id = (provider: string) => ids.find((candidate) => candidate.provider === provider)?.externalId
  switch (type) {
    case 'Movie':
      return keyed(id(PROVIDERS.tmdbMovie), (value) => buildTmdbMediaKey('movie', Number(value)))
    case 'Series':
      return keyed(id(PROVIDERS.tmdbTv), (value) => buildTmdbMediaKey('tv', Number(value)))
    case 'MusicArtist':
      return keyed(id(PROVIDERS.musicbrainzArtist), buildMusicBrainzArtistKey)
    case 'MusicAlbum':
      return keyed(id(PROVIDERS.musicbrainzReleaseGroup), (value) => buildMusicBrainzMediaKey('release-group', value))
    case 'Audio':
      return keyed(id(PROVIDERS.musicbrainzRecording), (value) => buildMusicBrainzMediaKey('recording', value))
    case 'Book':
    case 'AudioBook':
      for (const candidate of ids) {
        const book = bookOfExternalId(candidate)
        if (book) return book.mediaKey
      }
      return null
    default:
      return null
  }
}

function keyed(value: string | undefined, build: (value: string) => string): string | null {
  return value === undefined ? null : build(value)
}
