import type { MediaKind } from './common'

export interface MediaSearchItem {
  logoUrl?: string | null
  id: number
  kind: MediaKind
  title: string
  originalTitle: string
  overview: string
  posterUrl: string | null
  backdropUrl: string | null
  releaseYear: string | null
  rating: number | null
  genres: string[]
}

export interface BookCover {
  source: 'openlibrary' | 'doubanbook' | 'googlebooks'
  size: 'small' | 'medium' | 'large'
  url: string
}

export interface BookEditionSummary {
  mediaKey: string
  openLibraryId: string
  title: string | null
  publishYear: number | null
  languages: string[]
  isbnCandidates: string[]
}

export interface BookSearchItem {
  held?: boolean
  isbnCount?: number
  mediaKey: string
  title: string
  authors: string[]
  languages: string[]
  firstPublishYear: number | null
  coverUrl: string | null
  isbnCandidates: string[]
  editionKeys: string[]
  aliases: string[]
  /**
   * The authors with the id of their page (`OL23919A`, or `douban-<id>` for a Douban author Open
   * Library does not hold), in `authors`' order; an author whose id the source does not give has null.
   */
  authorRefs?: BookAuthorRef[]
}

/** A book's author as a page names them, and the id of their author page when it is known. */
export interface BookAuthorRef {
  name: string
  id: string | null
}

/** An author page (`/books/authors/:id`): who they are; their works are read page by page. */
export interface BookAuthorDetails {
  /** `OL23919A`, or `douban-<id>` for a Douban author Open Library does not hold. */
  id: string
  name: string
  /** Other names they go by (a Latin spelling, a pen name), to tell them apart. */
  alternateNames: string[]
  photoUrl: string | null
  birthYear: number | null
  deathYear: number | null
  biography: BookAuthorBiography | null
}

export interface BookAuthorBiography {
  text: string
  source: 'wikipedia' | 'doubanbook' | 'openlibrary'
  url: string | null
}

export interface ResourcePage<T> {
  results: T[]
  page: number
  totalPages: number
  totalResults: number
}

export interface BookDetails extends BookSearchItem {
  degraded?: boolean
  requestedId?: string
  authorIds?: string[]
  description: string | null
  /** The work's subjects, as Open Library lists them. */
  subjects: string[]
  covers: BookCover[]
  workKey: string | null
  editionKey: string | null
  editions: BookEditionSummary[]
  /** The title as Open Library gives it, when the shown title is another one (a Chinese reader's, from Douban). */
  originalTitle?: string | null
  /** A reader score from Douban (out of 10) or Google Books (out of 5), with how many readers gave it. */
  rating?: BookRating | null
  pageCount?: number | null
  publisher?: string | null
  translators?: string[]
  /** The series the edition belongs to, as Douban names it. */
  series?: string | null
}

export interface BookRating {
  source: 'doubanbook' | 'googlebooks'
  value: number
  /** The score's top: 10 on Douban, 5 on Google Books. */
  scale: number
  votes: number
  url: string | null
}

export type MediaDiscoverSort =
  | 'popularity.desc'
  | 'vote_average.desc'
  | 'primary_release_date.desc'
  | 'first_air_date.desc'

export interface MediaDiscoverInput {
  kind: MediaKind
  language: string
  page: number
  sortBy?: MediaDiscoverSort
  genreId?: number
  originCountry?: string
  year?: number
  ratingGte?: number
}

export interface MediaDiscoverPage {
  results: MediaSearchItem[]
  page: number
  totalPages: number
  totalResults: number
}

export interface MediaChartPage extends MediaDiscoverPage {
  ranks: number[]
}

export interface MusicArtistCredit {
  id: string | null
  name: string
  joinPhrase: string
}

export interface MusicCoverArt {
  frontUrl: string | null
  frontThumbnailUrl: string | null
  backUrl: string | null
  backThumbnailUrl: string | null
}

export interface MusicAlbumSearchItem {
  mediaKey: string
  provider: 'musicbrainz'
  resourceType: 'release-group' | 'release'
  mbid: string
  releaseGroupMbid: string
  title: string
  artist: string | null
  artists: MusicArtistCredit[]
  firstReleaseDate: string | null
  releaseYear: string | null
  releaseDate: string | null
  country: string | null
  primaryType: string | null
  secondaryTypes: string[]
  disambiguation: string | null
  coverArt: MusicCoverArt
  scoreLabel?: string | null
}
export type MusicDiscoveryRange = 'week' | 'month' | 'year' | 'all_time'
export type MusicReleaseType = 'album' | 'ep' | 'single'

/**
 * An entry of a music chart (Deezer, Apple Music, or Spotify's through kworb.net): an album, a song
 * or an artist. It carries the chart's own artwork, and opens at its MusicBrainz page by the match
 * AirMeta keeps, which stays the catalogue (ADR 0016).
 */
export interface MusicChartItem {
  /**
   * `<provider>:album:<id>`, `<provider>:track:<id>`, or for Deezer `deezer:artist:<id>`. A kworb.net
   * song is keyed by its Spotify track id.
   */
  mediaKey: string
  provider: 'deezer' | 'applemusic' | 'kworb' | 'listenbrainz'
  rank?: number
  releaseMbid?: string | null
  listenCount?: number | null
  resourceType: 'album' | 'track' | 'artist'
  /**
   * The key of the page it opens: the MusicBrainz key of what it is (`musicbrainz:recording:<mbid>`
   * for a song, `musicbrainz:release-group:<mbid>` for an album, `musicbrainz:artist:<mbid>` for an
   * artist) when AirMeta has matched it, else its source's key (`deezer|applemusic|spotify:<type>:<id>`).
   */
  pageKey: string
  /** The album's or song's title, or the artist's name. */
  title: string
  /** Who made the album or song; null for an artist. */
  artist: string | null
  /** The song's album; null for an album or an artist. */
  albumTitle: string | null
  /** What kind of release the album is; null for a song or an artist. */
  releaseType: MusicReleaseType | null
  /** YYYY-MM-DD, when the chart says. */
  releaseDate: string | null
  explicit: boolean
  imageUrl: string | null
  thumbnailUrl: string | null
  /** How the song is moving on a chart that says so (Spotify's, through kworb.net); else null. */
  standing: MusicChartStanding | null
}

/** A song's place on a daily chart, against the day before. */
export interface MusicChartStanding {
  /** Places up (positive) or down; 0 for no move, null for a new or returning song. */
  move: number | null
  /** `new` the first time on the chart, `returning` back after dropping off, else null. */
  entry: 'new' | 'returning' | null
  /** Days on the chart. */
  days: number
  /** The best rank it has reached. */
  peak: number
  /** Plays that day, when known. */
  streams: number | null
}

export interface MusicAlias {
  name: string
  locale: string | null
  primary: boolean
  type: string | null
}

export interface MusicReleaseSummary {
  mediaKey: string
  mbid: string
  title: string
  date: string | null
  country: string | null
  status: string | null
  barcode: string | null
  formats: string[]
}

export interface MusicTrack {
  position: number
  number: string | null
  title: string
  lengthMs: number | null
  recordingMbid: string | null
  recordingMediaKey: string | null
  isrcs: string[]
}

/** A MusicBrainz artist a search found, to open or follow. */
export interface MusicArtistSearchItem {
  /** `musicbrainz:artist:<mbid>`. */
  mediaKey: string
  name: string
  type: string | null
  country: string | null
  disambiguation: string | null
  /** The artist's photo (Deezer's), or null when none is known. */
  photoUrl: string | null
}

/** A MusicBrainz recording a search found, to request as a song. */
export interface MusicSongSearchItem {
  /** `musicbrainz:recording:<mbid>`. */
  mediaKey: string
  title: string
  artists: string[]
  durationMs: number | null
  disambiguation: string | null
  /** The album the song is filed under when it is got. */
  album: { mediaKey: string; title: string; releaseYear: string | null } | null
  /** The cover of that album (Deezer's, else the Cover Art Archive's), or null without an album. */
  coverUrl: string | null
}

export interface MusicRecordingDetails {
  mediaKey: string
  title: string
  artists: MusicArtistCredit[]
  durationMs: number | null
  isrcs: string[]
  albumEditions: Array<{ mediaKey: string; title: string }>
  /** The album the song is filed under when it is got, by the same rules a request uses. */
  album: MusicRecordingAlbum | null
}

/** The MusicBrainz album a song is filed under. */
export interface MusicRecordingAlbum {
  /** `musicbrainz:release-group:<mbid>`. */
  mediaKey: string
  releaseGroupMbid: string
  title: string
  primaryType: string | null
  releaseYear: string | null
  coverArt: MusicCoverArt
}

/** A music service whose ids AirMeta maps to MusicBrainz. */
export const MUSIC_ID_SOURCES = ['deezer', 'spotify', 'applemusic'] as const
export type MusicIdSource = (typeof MUSIC_ID_SOURCES)[number]
/** What a source's id names. */
export const MUSIC_ID_TYPES = ['track', 'album', 'artist'] as const
export type MusicIdType = (typeof MUSIC_ID_TYPES)[number]

export interface MusicMedium {
  position: number
  format: string | null
  title: string | null
  trackCount: number
  tracks: MusicTrack[]
}

export interface MusicAlbumDetails extends MusicAlbumSearchItem {
  relatedAlbums?: MusicArtistDetails['albums']
  detailMediaKey: string
  releaseMbid: string | null
  preferredRelease: MusicReleaseSummary | null
  releases: MusicReleaseSummary[]
  releaseDate: string | null
  country: string | null
  barcode: string | null
  aliases: MusicAlias[]
  formats: string[]
  media: MusicMedium[]
  /** The album's genres on MusicBrainz, most voted first. */
  genres?: string[]
}

/**
 * An album as its release-group read gives it, without tracks: its preferred edition, which has
 * them, is read apart (`preferredEditionKey`, a `musicbrainz:release:` key).
 */
export interface MusicAlbumOverview extends MusicAlbumSearchItem {
  /** The album's genres on MusicBrainz, most voted first. */
  genres: string[]
  preferredEditionKey: string | null
}

/** A release group of an artist's discography. */
export interface MusicArtistRelease extends MusicAlbumSearchItem {
  /** An unverified Cover Art Archive cover to try when `coverArt` has none. */
  fallbackImageUrl?: string | null
  /** Another artist leads the release: the artist appears on it. */
  appearance: boolean
  /** ListenBrainz's all-time listens, or null when it has not counted the release. */
  listenCount: number | null
}

/** A band of a musician, or a member of a band, as MusicBrainz relates them. */
export interface MusicArtistLink {
  mediaKey: string
  mbid: string
  name: string
  beginYear: number | null
  endYear: number | null
  ended: boolean
}

/** One of an artist's most listened songs, as ListenBrainz ranks them. */
export interface MusicArtistTopTrack {
  /** `musicbrainz:recording:<mbid>`. */
  mediaKey: string
  title: string
  artist: string
  durationMs: number | null
  listenCount: number
  /** The release ListenBrainz counted the listens on. */
  albumTitle: string | null
  coverUrl: string | null
  thumbnailUrl: string | null
}

/** A MusicBrainz artist with their whole official discography, newest first. */
export interface MusicArtistDetails {
  mediaKey: string
  mbid: string
  name: string
  type: string | null
  country: string | null
  disambiguation: string | null
  beginYear: string | null
  endYear: string | null
  genres: string[]
  /** Every official release group: albums, singles and EPs, compilations, live, soundtracks, remixes and appearances. */
  albums: MusicArtistRelease[]
  /** Up to six of the artist's own studio albums, most listened first. */
  essentialAlbums?: MusicArtistRelease[]
  /** The artist's most listened songs, in listen order. */
  topTracks?: MusicArtistTopTrack[]
  /** A band's members. */
  members?: MusicArtistLink[]
  /** The bands a musician plays in. */
  groups?: MusicArtistLink[]
  /** ListenBrainz's all-time totals for the artist. */
  listens?: { listenCount: number; listenerCount: number | null } | null
  /** Deezer's photo of the artist, when Deezer knows them. */
  photoUrl: string | null
  /** A wide photo of the artist from fanart.tv, for the top of the page. */
  backgroundUrl: string | null
  requestedId?: string
  degraded?: boolean
  imageSource?: 'deezer' | 'fanart' | null
  sourceLinks?: { deezerId: string | null; wikidataId: string | null }
  similarArtists?: {
    mbid: string | null
    deezerId: string
    name: string
    imageUrl: string | null
    thumbnailUrl: string | null
  }[]
  /** The Wikipedia summary of the artist, with a link to the full article. */
  biography: { summary: string; url: string } | null
}

export interface MediaGenre {
  id: number
  name: string
}

export interface MediaCredit {
  id: number
  name: string
  role: string
  portraitUrl: string | null
}

export interface MediaPerson {
  id: number
  name: string
  biography: string | null
  birthday: string | null
  deathday: string | null
  placeOfBirth: string | null
  knownForDepartment: string | null
  portraitUrl: string | null
}

/** A person found by name, with the titles they are known for. */
export interface PersonSearchItem {
  id: number
  name: string
  knownForDepartment: string | null
  portraitUrl: string | null
  /** Titles of their best-known films and series, most popular first. */
  knownFor: string[]
}

/** How a person is credited on a title: in the cast, or in the crew as its director. */
export interface PersonCredit {
  kind: 'cast' | 'crew'
  /** The character played (cast), or the job (crew: `Director`). */
  role: string | null
  media: MediaSearchItem
}

export interface MediaPersonCredits {
  person: MediaPerson
  /** Cast credits, then directing credits, each most popular first and each title once. */
  credits: PersonCredit[]
}

export interface MediaExternalIds {
  tmdb: string
  imdb: string | null
  tvdb: string | null
}

export type MediaWatchProviderGroupType = 'stream' | 'free' | 'ads' | 'rent' | 'buy'

export interface MediaWatchProvider {
  id: number
  name: string
  logoUrl: string | null
  url: string | null
}

export interface MediaWatchProviderGroup {
  type: MediaWatchProviderGroupType
  providers: MediaWatchProvider[]
}

export interface MediaWatchInfo {
  region: string
  link: string
  groups: MediaWatchProviderGroup[]
}

export interface MediaWatchClickouts {
  clickouts: Record<string, string>
}

export interface MediaVideo {
  name: string
  site: string
  type: string
  key: string
  official: boolean
  url: string
}

export interface MediaImage {
  type: 'backdrop' | 'poster' | 'logo'
  url: string
  width: number | null
  height: number | null
}

export interface MediaReleaseInfo {
  certification: string | null
  releaseDate: string | null
}

export interface MediaSeasonSummary {
  id: number
  seasonNumber: number
  title: string
  overview: string
  posterUrl: string | null
  airDate: string | null
  episodeCount: number | null
  rating: number | null
}

export interface MediaEpisode {
  id: number
  episodeNumber: number
  title: string
  overview: string
  stillUrl: string | null
  airDate: string | null
  runtime: string | null
  rating: number | null
}

export interface MediaSeasonDetails extends MediaSeasonSummary {
  seriesId: number
  episodes: MediaEpisode[]
}

/** A TMDB collection: films released as one series, such as Dune. */
export interface MediaCollection {
  id: number
  name: string
  parts: MediaSearchItem[]
}

export interface MediaDetails extends MediaSearchItem {
  aliases: string[]
  englishTitle: string | null
  genres: string[]
  tagline: string | null
  status: string | null
  homepage: string | null
  runtime: string | null
  language: string | null
  country: string | null
  director: string | null
  /** The director's TMDB person id, for a film; null for a series. */
  directorId: number | null
  writers: string[]
  cast: MediaCredit[]
  watch: MediaWatchInfo | null
  videos: MediaVideo[]
  images: MediaImage[]
  /** The title's logo art, in the reader's language when there is one. */
  logoUrl: string | null
  /** The film's collection (a TMDB series such as Dune), with its films in release order. */
  collection: MediaCollection | null
  /** Other films by the same director, most popular first. Empty for a series. */
  directorFilms: MediaSearchItem[]
  recommendations: MediaSearchItem[]
  similar: MediaSearchItem[]
  seasons: MediaSeasonSummary[]
  releaseInfo: MediaReleaseInfo | null
  ids: MediaExternalIds
  /** Scores from other sites, when OMDb or Bangumi is turned on. */
  externalRatings?: MediaExternalRating[]
}

/** The metadata providers an admin configures as a media source. */
export const MEDIA_SOURCE_KINDS = ['tmdb', 'musicbrainz', 'openlibrary'] as const
export type MediaSourceKind = (typeof MEDIA_SOURCE_KINDS)[number]

/** The language metadata is read in when neither the request nor the source names one. */
export const DEFAULT_METADATA_LANGUAGE = 'en-US'

export const MEDIA_SOURCE_CONNECTIONS = ['proxy', 'direct'] as const
export type MediaSourceConnection = (typeof MEDIA_SOURCE_CONNECTIONS)[number]

export interface TmdbRuntimeConfig extends MetadataSourceRuntimeConfig {
  language: string
}

export interface MetadataSourceRuntimeConfig {
  connection: MediaSourceConnection
  /** AirMeta mirrors this provider, so the proxy connection can be chosen. */
  proxyAvailable: boolean
  configured: boolean
}

export interface AppRuntimeConfig {
  tmdb: TmdbRuntimeConfig
  musicbrainz: MetadataSourceRuntimeConfig
  openlibrary: MetadataSourceRuntimeConfig
}

/** Optional providers that add to what the primary sources give (Admin › Metadata › Sources). */
export const METADATA_ADDON_IDS = [
  'airmeta',
  'omdb',
  'fanart',
  'mdblist',
  'bangumi',
  'tvmaze',
  'anizip',
  'doubanbook',
] as const
export type MetadataAddonId = (typeof METADATA_ADDON_IDS)[number]

/** One optional provider's settings. The API key is shown masked, never in full. */
export interface MetadataAddon {
  id: MetadataAddonId
  enabled: boolean
  /** Whether the administrator can give this provider their own API key. */
  takesKey: boolean
  /** Whether the administrator can turn this provider off. */
  switchable: boolean
  /** Whether this provider needs the administrator's API key before it can be turned on. */
  requiresKey: boolean
  /** Whether a route to the provider is available or its switch can ask for the required key. */
  available: boolean
  /** AirMeta serves this provider, so it reads AirMeta while no key of the administrator's is stored. */
  servedByAirMeta: boolean
  connection: MediaSourceConnection | null
  /** The stored key's last four characters, or null when none is stored. */
  keyHint: string | null
  updatedAt: string | null
}

export interface MetadataAddonPatch {
  enabled?: boolean
  /** A new key; an empty string removes the stored one. */
  apiKey?: string
}

/** The language metadata is shown in: a TMDB language, or each title's original language. */
export const METADATA_LANGUAGES = ['zh-CN', 'en-US', 'original'] as const
export type MetadataLanguage = (typeof METADATA_LANGUAGES)[number]

export const METADATA_REFRESH_INTERVALS = ['daily', 'weekly', 'monthly'] as const
export type MetadataRefreshInterval = (typeof METADATA_REFRESH_INTERVALS)[number]

export interface MetadataPreferences {
  /**
   * The instance's default display language. A member's own choice comes first; with neither,
   * titles follow the member's interface language.
   */
  language: MetadataLanguage | null
  /** Posters and title logos prefer the display language's own version. */
  localizedArtwork: boolean
  refreshInterval: MetadataRefreshInterval
  /** When the last refresh pass caught up with every library item. */
  lastRefreshedAt: string | null
  /** When an admin last asked for a refresh now; items older than this are refreshed. */
  refreshRequestedAt: string | null
}

export type MetadataPreferencesPatch = Partial<
  Pick<MetadataPreferences, 'language' | 'localizedArtwork' | 'refreshInterval'>
>

/** A score another site gives a title, read through OMDb or Bangumi. */
export interface MediaExternalRating {
  source: 'imdb' | 'rottenTomatoes' | 'metacritic' | 'letterboxd' | 'trakt' | 'bangumi'
  /** As the site shows it: `8.5/10`, `92%`, `79/100`. */
  value: string
  url: string | null
}

export interface MediaSourceSummary {
  id: string
  description: string | null
  kind: MediaSourceKind
  connection: MediaSourceConnection
  enabled: boolean
  healthStatus: 'unknown' | 'online' | 'offline'
  healthMessage: string | null
  healthCheckedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface MediaSourceDetails extends MediaSourceSummary {
  credentials: Record<string, string>
  options: Record<string, string>
}

export interface MediaSourceHealth {
  status: 'unknown' | 'online' | 'offline'
  message: string | null
  checkedAt: string | null
}

export interface MediaSourceInput {
  description?: string
  kind: MediaSourceKind
  connection?: MediaSourceConnection
  credentials: Record<string, string>
  options: Record<string, string>
  enabled: boolean
}

/** How the calendar groups a library title: films, live-action series, or animated series. */
export type CalendarEntryKind = 'movie' | 'series' | 'animation'

/** A film release event; TMDB's theatrical (limited or wide), digital, and physical release types. */
export type CalendarMovieRelease = 'theatrical' | 'digital' | 'physical'

/**
 * Where a calendar event stands for the member: its film or episode is already in the library,
 * it is fetched once it airs (a followed season), or the title is only saved.
 */
export type CalendarEntryStatus = 'available' | 'following' | 'saved'

interface CalendarEntryBase {
  /** Stable within a response: the title's media key, the date, and the event. */
  id: string
  /** The local calendar day, YYYY-MM-DD. */
  date: string
  kind: CalendarEntryKind
  mediaKey: string
  tmdbId: number
  title: string
  posterUrl: string | null
  status: CalendarEntryStatus
}

export interface CalendarReleaseEntry extends CalendarEntryBase {
  type: 'release'
  kind: 'movie'
  release: CalendarMovieRelease
}

export interface CalendarEpisodeEntry extends CalendarEntryBase {
  type: 'episode'
  kind: 'series' | 'animation'
  seasonNumber: number
  episodeNumber: number
  episodeTitle: string | null
  seasonFinale: boolean
  /** When the episode first airs, an ISO 8601 instant from TVmaze; null when the time is unknown. */
  airTime: string | null
}

export type CalendarEntry = CalendarReleaseEntry | CalendarEpisodeEntry

export interface CalendarRange {
  /** First day, inclusive, YYYY-MM-DD. */
  from: string
  /** Last day, inclusive, YYYY-MM-DD. */
  to: string
}

export const SUBTITLE_SOURCE_IDS = ['assrt', 'opensubtitles'] as const
export type SubtitleSourceId = (typeof SUBTITLE_SOURCE_IDS)[number]
