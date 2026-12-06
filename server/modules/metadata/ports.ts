// What the metadata module reads and writes through: the outside sources an administrator sets
// up, AirMeta, and the providers' own APIs.

import type { HealthStatus, MediaKind } from '@shared/types/common'
import type {
  BookDetails,
  BookEditionSummary,
  CalendarRange,
  MediaChartPage,
  MediaCollection,
  MediaDetails,
  MediaDiscoverInput,
  MediaDiscoverPage,
  MediaExternalIds,
  MediaExternalRating,
  MediaGenre,
  MediaPersonCredits,
  MediaSearchItem,
  MediaSeasonDetails,
  MediaSeasonSummary,
  MediaSourceInput,
  MediaSourceKind,
  MetadataAddonId,
  MusicAlbumDetails,
  MusicAlbumOverview,
  MusicAlbumSearchItem,
  MusicArtistDetails,
  MusicArtistSearchItem,
  MusicChartItem,
  MusicDiscoveryRange,
  MusicIdSource,
  MusicIdType,
  MusicRecordingDetails,
  MusicReleaseSummary,
  MusicSongSearchItem,
  PersonSearchItem,
  ResourcePage,
  SubtitleSourceId,
} from '@shared/types/metadata'
import type { MediaSchedule } from './domain/calendar'
import type { RecordingCandidate } from './domain/music-match'

/** A primary source as stored: its credentials opened, its instants as ISO strings. */
export interface MediaSourceRecord {
  id: string
  description: string | null
  kind: MediaSourceKind
  credentials: Record<string, string>
  /** `connection` (proxy or direct) and what the administrator set beside it, such as `language`. */
  options: Record<string, string>
  enabled: boolean
  healthStatus: HealthStatus
  healthMessage: string | null
  healthCheckedAt: string | null
  createdAt: string
  updatedAt: string
}

/** The outcome of one connection check. */
export interface SourceHealthPatch {
  status: 'online' | 'offline'
  message: string
  checkedAt: string
}

/** The primary catalogues (TMDB, MusicBrainz, Open Library) an administrator set up. */
export interface MediaSourcesRepo {
  list(): Promise<MediaSourceRecord[]>
  get(id: string): Promise<MediaSourceRecord | null>
  findEnabled(kind: MediaSourceKind): Promise<MediaSourceRecord | null>
  create(input: MediaSourceInput): Promise<MediaSourceRecord>
  /** Null when the source changed since `expectedUpdatedAt` or is gone. */
  update(id: string, input: MediaSourceInput, expectedUpdatedAt: string): Promise<MediaSourceRecord | null>
  /** Leaves the row as a tombstone; false when the source changed since `expectedUpdatedAt` or is gone. */
  delete(id: string, expectedUpdatedAt: string): Promise<boolean>
  /** Records a check unless a later one is recorded already, and returns the source as it stands. */
  setHealth(id: string, health: SourceHealthPatch): Promise<MediaSourceRecord | null>
}

export interface MetadataAddonRecord {
  id: MetadataAddonId
  enabled: boolean
  apiKey: string | null
  updatedAt: string | null
}

/** The optional metadata providers an administrator switched on or gave a key. */
export interface MetadataSettingsRepo {
  listAddons(): Promise<MetadataAddonRecord[]>
  saveAddon(id: MetadataAddonId, input: { enabled: boolean; apiKey: string | null }): Promise<MetadataAddonRecord>
}

/** The fanart.tv lookup: a film by its TMDB id, a series by its TVDB id. */
export type FanartTitle = { kind: 'movie'; tmdbId: number } | { kind: 'tv'; tvdbId: string }

export interface BangumiSubject {
  id: number
  name: string
  nameCn: string | null
  score: number | null
  imageUrl: string | null
}

/** Where a keyed add-on reads: AirMeta without a key, or the provider itself with the administrator's. */
export interface AddonTarget {
  baseUrl: string
  apiKey: string | null
}

/**
 * Where Bangumi is read: AirMeta's mirror, or Bangumi's public API. Bangumi searches only by
 * POST and AirMeta serves that search as a GET, so unlike other targets this one says which.
 */
export interface BangumiTarget {
  baseUrl: string
  viaAirMeta: boolean
}

/** The optional providers' own APIs. Each method throws when the provider cannot answer. */
export interface MetadataAddonsProvider {
  /** IMDb, Rotten Tomatoes and Metacritic scores for an IMDb id. */
  omdbRatings(target: AddonTarget, imdbId: string): Promise<{ title: string | null; ratings: MediaExternalRating[] }>
  /** The best title logo, preferring `language` (a two-letter code) and then English. */
  fanartLogo(target: AddonTarget, title: FanartTitle, language: string | null): Promise<string | null>
  /** Scores MDBList aggregates for an IMDb id, such as Letterboxd and Trakt. */
  mdblistRatings(
    target: AddonTarget,
    kind: 'movie' | 'show',
    imdbId: string,
  ): Promise<{ title: string | null; ratings: MediaExternalRating[] }>
  /** The anime Bangumi lists under this name, best match first; null when none. */
  bangumiSearch(target: BangumiTarget, name: string): Promise<BangumiSubject | null>
  bangumiSubject(target: BangumiTarget, id: number): Promise<BangumiSubject>
}

/** TVmaze, read for the times episodes air. */
export interface AirTimeProvider {
  /**
   * The air instants of a series' episodes by `s<season>e<episode>`, found by its TheTVDB or IMDb id.
   * Empty when TVmaze does not know the series or cannot be reached.
   */
  airTimes(baseUrl: string, ids: { tvdb: number | null; imdb: string | null }): Promise<Map<string, string>>
}

/** ani.zip's anime episode mappings, read to place an episode its file numbers from the start of the series. */
export interface AnimeEpisodeProvider {
  /**
   * When the series' episode with this absolute number aired, and how many of its episodes aired
   * earlier that same day; null when ani.zip does not know the series, the episode or its date.
   */
  airing(
    baseUrl: string,
    tmdbId: number,
    absoluteNumber: number,
  ): Promise<{ date: string; sameDayBefore: number } | null>
}

/** A metadata provider whose API Airkino reads: directly, or through the AirMeta mirror. */
export type MetadataProviderId =
  | 'tmdb'
  | 'musicbrainz'
  | 'openlibrary'
  | 'omdb'
  | 'fanart'
  | 'mdblist'
  | 'tvmaze'
  | 'anizip'
  | 'bangumi'
  | 'doubanbook'

/**
 * Where to send one provider's API requests. The base URL is either the provider's own API
 * or the cloud mirror of it; adapters read both the same way and never know which one it is.
 */
export interface SourceTarget {
  baseUrl: string
  signal?: AbortSignal
  /** The provider's own credentials, present only when the admin brought them. */
  auth?: { apiKey: string }
  language: string
  /**
   * Posters and title logos prefer the language's own version (the default). False prefers
   * the original or English art.
   */
  localizedArtwork?: boolean
  /** Titles show in their original language: `language` is then the fallback for the rest. */
  originalLanguage?: boolean
}

export interface MetadataReadOptions {
  signal?: AbortSignal
  /** Collect a busy response in the caller instead of recording this read on its own. */
  onBusy?: (retryAfterSeconds: number) => void
}

/** AirMeta, the metadata mirror for proxy connections. */
export interface MetadataCloud {
  /** The base URL the cloud mirrors this provider's API at, or undefined when it does not. */
  baseUrl(provider: MetadataProviderId): string | undefined
  /** The providers the cloud says it mirrors; empty when it cannot be reached. */
  providers(options?: MetadataReadOptions): Promise<MetadataProviderId[]>
  /**
   * Reads many mirrored paths in one request (AirMeta's `POST /v1/batch`), one answer per read in
   * order. Never throws: a read the cloud refuses or cannot answer comes back with that status
   * (429 when the client's budget is spent, 502 when the cloud cannot be reached), the rest intact.
   */
  batch(reads: MetadataRead[], options?: MetadataReadOptions): Promise<MetadataReadResult[]>
}

/** AirMeta's own services besides the providers it mirrors: `ids` maps music services' ids to MusicBrainz. */
export type AirMetaService = 'ids'

/** One read of a mirrored provider or of AirMeta's own service: its path under `/v1/<provider>/`, with the query. */
export interface MetadataRead {
  provider: MetadataProviderId | AirMetaService
  path: string
}

/** A song, album or artist of a music service, by its id there, with what the service calls it. */
export interface MusicIdQuery {
  source: MusicIdSource
  type: MusicIdType
  id: string
  title?: string
  artist?: string
}

/** What AirMeta knows of a music service's item: its MusicBrainz ids (null while unmatched), title and artist. */
export interface MusicIdMatch {
  musicbrainz: { recording: string | null; releaseGroup: string | null; artist: string | null } | null
  title: string | null
  artist: string | null
}

/** AirMeta's map of Deezer, Spotify and Apple Music ids to MusicBrainz ids. */
export interface MusicIdMap {
  /**
   * Each item's match, in order: null where the service has no such item, undefined where AirMeta
   * could not answer for it. Throws when AirMeta cannot be reached.
   */
  match(queries: MusicIdQuery[], options?: MetadataReadOptions): Promise<(MusicIdMatch | null | undefined)[]>
}

/** A film site's film AirMeta maps to TMDB: a Douban subject id, or a Letterboxd slug. */
export interface FilmIdQuery {
  source: 'douban' | 'letterboxd'
  id: string
}

/** AirMeta's map of Douban and Letterboxd films to TMDB films and series. */
export interface FilmIdMap {
  /**
   * Each film's TMDB title, in order: null where AirMeta knows of none, undefined where it has no
   * answer yet (it matches the film in the background) or could not answer. Throws when AirMeta
   * cannot be reached.
   */
  match(queries: FilmIdQuery[], options?: MetadataReadOptions): Promise<(TmdbTitleRef | null | undefined)[]>
}

export interface MetadataReadResult {
  status: number
  body: unknown
  /** Present when AirMeta refused this read while busy. */
  retryAfterSeconds?: number
  /** Present when AirMeta gave this read no answer of its own: its batch was refused or never answered. */
  unanswered?: true
}

/**
 * Which Deezer chart to read: what it ranks, in which genre (0 is every genre), and the page. A
 * genre's artists are the artists of its song chart, ranked by their best position.
 */
export interface MusicChartQuery {
  kind: 'albums' | 'tracks' | 'artists'
  genreId: number
  page: number
  pageSize: number
}

/** Deezer's music charts and newest releases. */
export interface MusicChartProvider {
  /** One page of a chart. Throws MusicProviderError when Deezer cannot be read. */
  chart(query: MusicChartQuery): Promise<ResourcePage<MusicChartItem>>
  /** One page of the newest albums Deezer's editors list. Throws likewise. */
  newReleases(input: { page: number; pageSize: number }): Promise<ResourcePage<MusicChartItem>>
}

export interface MusicCountryChartQuery {
  /** The storefront's two-letter code, e.g. `cn`. */
  country: string
  kind: 'albums' | 'songs'
  page: number
  pageSize: number
}

/** Apple Music's most played albums and songs in one country. */
export interface MusicCountryChartProvider {
  /** One page of the country's chart. Throws MusicProviderError when Apple Music cannot be read. */
  chart(query: MusicCountryChartQuery): Promise<ResourcePage<MusicChartItem>>
}

export interface SpotifyChartQuery {
  /** The country's two-letter code, e.g. `jp`. */
  country: string
  page: number
  pageSize: number
}

export interface SpotifyChartProvider {
  chart(query: SpotifyChartQuery): Promise<ResourcePage<MusicChartItem>>
}

export interface ListenBrainzChartProvider {
  chart(query: {
    range: MusicDiscoveryRange
    kind: 'albums' | 'tracks'
    page: number
    pageSize: number
  }): Promise<ResourcePage<MusicChartItem>>
}

export type MusicArtistLookup = Omit<MusicArtistDetails, 'photoUrl' | 'backgroundUrl' | 'biography'>

export interface MusicDetailProvider {
  album(mbid: string): Promise<MusicAlbumDetails & { degraded: boolean }>
  recording(mbid: string): Promise<MusicRecordingDetails>
  artist(mbid: string, language: string): Promise<Omit<MusicArtistDetails, 'albums'>>
  similar(mbid: string): Promise<NonNullable<MusicArtistDetails['similarArtists']>>
  /** The artist's most listened songs, in listen order; empty when ListenBrainz cannot rank them. */
  topTracks(mbid: string): Promise<NonNullable<MusicArtistDetails['topTracks']>>
}

export interface ArtistAlbumsProvider {
  read(mbid: string): Promise<{ photoUrl: string | null; albums: MusicArtistDetails['albums'] }>
}

/** The MusicBrainz target music catalogue requests use. */
export interface MusicSourceTargets {
  musicbrainz: SourceTarget
}

export interface MediaProvider {
  search(source: SourceTarget, query: string): Promise<MediaSearchItem[]>
  searchPage(source: SourceTarget, input: { query: string; page: number; kind?: MediaKind }): Promise<MediaDiscoverPage>
  chartPage(
    source: SourceTarget,
    input: { chart: 'trending' | 'popular'; kind?: MediaKind; period?: 'day' | 'week'; page: number },
  ): Promise<MediaChartPage>
  trending(source: SourceTarget): Promise<MediaSearchItem[]>
  popular(source: SourceTarget, kind: MediaKind): Promise<MediaSearchItem[]>
  discover(source: SourceTarget, input: Omit<MediaDiscoverInput, 'language'>): Promise<MediaDiscoverPage>
  genres(source: SourceTarget, kind: MediaKind): Promise<MediaGenre[]>
  summary(source: SourceTarget, kind: MediaKind, id: number): Promise<MediaSearchItem>
  summaries?(
    source: SourceTarget,
    titles: readonly TmdbTitleRef[],
  ): Promise<Array<PromiseSettledResult<MediaSearchItem>>>
  details(source: SourceTarget, kind: MediaKind, id: number, watchRegion: string): Promise<MediaDetails>
  /** Slower per-title reads: collection, director's films, and original-language TMDB logo fallback. */
  titleExtras(source: SourceTarget, kind: MediaKind, id: number): Promise<TmdbTitleExtras>
  /** The facts a title's core read gives beyond its details, such as its collection; remembered from `details`. */
  titleFacts(source: SourceTarget, kind: MediaKind, id: number): Promise<MediaDetailsCoreFacts>
  /** Season summaries of a series from one TMDB details read without enrichment. */
  seasons(source: SourceTarget, id: number): Promise<MediaSeasonSummary[]>
  season(source: SourceTarget, id: number, seasonNumber: number): Promise<MediaSeasonDetails>
  personCredits(source: SourceTarget, id: number): Promise<MediaPersonCredits>
  /** People whose name matches, most popular first. */
  searchPeople(source: SourceTarget, query: string): Promise<PersonSearchItem[]>
  /** A TMDB film series with every part, oldest first; null when TMDB knows no such collection. */
  collection(source: SourceTarget, id: number): Promise<TmdbCollection | null>
  watchClickouts(kind: MediaKind, id: number, watchRegion: string): Promise<Record<string, string>>
  /**
   * A title's dated releases (films) or episodes (series). For a series only the
   * seasons that can overlap `range` are read; events are not filtered by it.
   */
  schedule(source: SourceTarget, kind: MediaKind, id: number, range: CalendarRange): Promise<MediaSchedule>
  /** Optional batched schedule lookup (e.g. through AirMeta `/v1/batch`), returning settled results in order. */
  schedules?(
    source: SourceTarget,
    reads: ReadonlyArray<{ kind: MediaKind; id: number; range: CalendarRange }>,
  ): Promise<Array<PromiseSettledResult<MediaSchedule>>>
  /** The title's IMDb id, or null when TMDB knows none. */
  imdbId(source: SourceTarget, kind: MediaKind, id: number): Promise<string | null>
  /** The film or series TMDB knows by this IMDb id, or null when it knows none. */
  findByImdbId(source: SourceTarget, imdbId: string): Promise<ImdbTitle | null>
  /** A public TMDB list (themoviedb.org/list/<id>), every page; null when TMDB knows no such list. */
  list(source: SourceTarget, id: string): Promise<{ name: string; items: TmdbTitleRef[] } | null>
  /** Throws when the source is unreachable or its credentials are invalid. */
  probe(target: SourceTarget): Promise<void>
}

/** Lightweight facts from a title's core TMDB read, kept for its follow-up extras request. */
export interface MediaDetailsCoreFacts {
  kind: MediaKind
  id: number
  title: string
  originalTitle: string
  language: string | null
  originalLanguageCode: string | null
  genres: string[]
  ids: MediaExternalIds
  collectionId: number | null
  directorId: number | null
  logoUrl: string | null
  hasPreferredLogo: boolean
  /** A film's dated releases by kind, when the read that gave these facts carried its release dates. */
  releases?: MediaSchedule['releases']
}

/** TMDB-side extras for a title page, returned with the core facts add-ons need. */
export interface TmdbTitleExtras {
  facts: MediaDetailsCoreFacts
  collection: MediaCollection | null
  directorFilms: MediaSearchItem[]
  /** Original-language TMDB logo fallback when core lacked a preferred logo; null otherwise. */
  logoUrl: string | null
}

/** A TMDB film series (Dune), as TMDB describes it. */
export interface TmdbCollection {
  id: number
  name: string
  overview: string | null
  posterUrl: string | null
  backdropUrl: string | null
  /** Oldest first. */
  parts: Array<{ media: MediaSearchItem; releaseDate: string | null }>
}

export class BookProviderError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message)
    this.name = 'BookProviderError'
  }
}

/** Legacy Open Library edition addresses and the configured source's connectivity probe. */
export interface BookProvider {
  details(source: SourceTarget, mediaKey: string): Promise<BookDetails>
  editions(
    source: SourceTarget,
    mediaKey: string,
    page: number,
    pageSize: number,
  ): Promise<ResourcePage<BookEditionSummary>>
  probe(source: SourceTarget): Promise<void>
}

export interface BookListItem {
  work: string | null
  doubanId?: string | null
  doubanIds?: string[]
  title: string
  localizedTitle: string | null
  authors?: { id: string | null; name: string | null; doubanId?: string | null }[]
  languages?: string[]
  firstPublishYear: number | null
  coverUrl: string | null
  isbns13: string[]
  isbnCount?: number
}

export interface ComposedBookResponses {
  page: {
    items: BookListItem[]
    pagination: { page: number; pageSize: number; total: number | null; totalPages: number | null }
  }
  work: BookListItem & {
    requestedId: string
    degraded: boolean
    originalTitle: string | null
    description: string | null
    subjects: string[]
    thumbnailUrl: string | null
    pages: number | null
    publisher: string | null
    series: string | null
    translators: string[]
    rating: { value: number; count: number; source: 'doubanbook' | 'googlebooks' } | null
    editions: { key: string; title: string; year: number | null; isbn13: string | null; language: string | null }[]
  }
  author: {
    id: string
    name: string
    alternateNames: string[]
    photoUrl: string | null
    birthYear: number | null
    deathYear: number | null
    biography: { summary: string; url: string } | null
  }
}

export interface ComposedBooks {
  read<K extends keyof ComposedBookResponses>(
    kind: K,
    path: string,
    params: URLSearchParams,
    options?: MetadataReadOptions,
  ): Promise<ComposedBookResponses[K]>
}

export class MusicProviderError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message)
    this.name = 'MusicProviderError'
  }
}

export interface MusicSearchInput {
  q?: string
  artist?: string
  title?: string
  genre?: string
  releaseType?: 'album' | 'ep' | 'single'
  year?: string
  page: number
  pageSize: number
}

export interface MusicSearchResults<T> {
  items: T[]
  degraded?: boolean
}

export type MusicSearchPage = ResourcePage<MusicAlbumSearchItem> & Pick<MusicSearchResults<never>, 'degraded'>

export interface ComposedMusicSearch {
  albums(input: MusicSearchInput, options?: MetadataReadOptions): Promise<MusicSearchPage>
  artists(q: string, options?: MetadataReadOptions): Promise<MusicSearchResults<MusicArtistSearchItem>>
  songs(q: string, options?: MetadataReadOptions): Promise<MusicSearchResults<MusicSongSearchItem>>
}

export interface MusicProvider {
  search(
    source: MusicSourceTargets,
    input: MusicSearchInput,
    artworkLimit?: number,
    options?: MetadataReadOptions,
  ): Promise<MusicSearchPage>
  details(source: MusicSourceTargets, mediaKey: string): Promise<MusicAlbumDetails>
  /**
   * An album (`musicbrainz:release-group:<mbid>`) from one read, without tracks: `details` less the
   * second read of its preferred edition, which the caller reads apart when it wants the tracks.
   */
  album(source: MusicSourceTargets, mediaKey: string): Promise<MusicAlbumOverview>
  /** A MusicBrainz artist (`musicbrainz:artist:<mbid>`) with their albums. */
  artist(
    source: MusicSourceTargets,
    mediaKey: string,
    options?: { includeAlbums?: boolean },
  ): Promise<MusicArtistLookup>
  editions(
    source: MusicSourceTargets,
    mediaKey: string,
    page: number,
    pageSize: number,
  ): Promise<ResourcePage<MusicReleaseSummary>>
  recording(source: MusicSourceTargets, mediaKey: string): Promise<MusicRecordingDetails>
  /** Recordings MusicBrainz finds by title and artist, most relevant first. */
  findRecordings(
    source: MusicSourceTargets,
    input: { title: string; artist: string | null },
  ): Promise<RecordingCandidate[]>
  /** Throws when MusicBrainz is unreachable through this target. */
  probe(target: SourceTarget): Promise<void>
  /** Artists MusicBrainz finds by name, most relevant first. */
  searchArtists(
    source: MusicSourceTargets,
    query: string,
    artworkLimit?: number,
    options?: MetadataReadOptions,
  ): Promise<MusicSearchResults<MusicArtistSearchItem>>
  /** Songs MusicBrainz finds for a search such as "title artist", most relevant first. */
  searchSongs(
    source: MusicSourceTargets,
    query: string,
    artworkLimit?: number,
    options?: MetadataReadOptions,
  ): Promise<MusicSearchResults<MusicSongSearchItem>>
}

/** A TMDB film or series found by its IMDb id. */
export interface ImdbTitle {
  kind: MediaKind
  tmdbId: number
  title: string
  originalTitle: string | null
  year: string | null
}

/** A subtitle site as stored: its credentials opened, and how its last call went. */
export interface SubtitleSourceRecord {
  id: SubtitleSourceId
  enabled: boolean
  credentials: SubtitleSourceCredentials | null
  /** ok: the last call answered; quota: out of downloads until `resetAt`; error: the last call failed. */
  status: 'ok' | 'quota' | 'error' | null
  message: string | null
  resetAt: string | null
}

/** The subtitle sites an administrator set up (Admin › Metadata › Subtitles). */
export interface SubtitleSettingsRepo {
  listSources(): Promise<SubtitleSourceRecord[]>
  saveSource(record: SubtitleSourceRecord): Promise<void>
  setSourceStatus(
    id: SubtitleSourceId,
    status: Pick<SubtitleSourceRecord, 'status' | 'message' | 'resetAt'>,
  ): Promise<void>
}

/** A film or series by its TMDB id. */
export interface TmdbTitleRef {
  kind: 'movie' | 'tv'
  tmdbId: number
}

export interface SubtitleSourceCredentials {
  apiKey: string
  username?: string
  password?: string
}

/** What the metadata module gives the rest of the server. */
export interface Metadata {
  mediaSourcesRepo: MediaSourcesRepo
  metadataSettingsRepo: MetadataSettingsRepo
  subtitleSettingsRepo: SubtitleSettingsRepo
  metadataAddons: MetadataAddonsProvider
  /** AirMeta, the metadata mirror for proxy connections. */
  metadataCloud?: MetadataCloud
  mediaProvider: MediaProvider
  bookProvider: BookProvider
  composedBooks?: ComposedBooks
  /** The Douban cover proxy: Douban refuses covers to a browser on another site. */
  doubanCover?(url: string): Promise<Response | null>
  musicProvider: MusicProvider
  composedMusicSearch?: ComposedMusicSearch
  musicDetail?: MusicDetailProvider
  artistAlbums?: ArtistAlbumsProvider
  /** Deezer's music charts, read through AirMeta. */
  musicCharts?: MusicChartProvider
  /** Apple Music's country charts, read through AirMeta. */
  musicCountryCharts?: MusicCountryChartProvider
  /** Spotify's country song charts from kworb.net, read through AirMeta. */
  spotifyCharts?: SpotifyChartProvider
  listenBrainzCharts?: ListenBrainzChartProvider
  /** AirMeta's map of Deezer, Spotify and Apple Music ids to MusicBrainz ids. */
  musicIds?: MusicIdMap
  /** AirMeta's map of Douban and Letterboxd films to TMDB. */
  filmIds?: FilmIdMap
  airTimes: AirTimeProvider
  animeEpisodes: AnimeEpisodeProvider
}

/** A Douban book chart. */
export type DoubanBookList = 'top250' | 'latest'
