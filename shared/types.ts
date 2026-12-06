import type { DownloadStatus } from './downloads'
export type MediaKind = 'movie' | 'tv'
export type LibraryKind = MediaKind | 'music' | 'book'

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

export const BOOK_DISCOVER_SUBJECTS = [
  'fiction',
  'science_fiction',
  'fantasy',
  'mystery_and_detective_stories',
  'history',
] as const

export interface BookDiscover {
  shelves: Record<string, BookSearchItem[]>
  library: LibraryBook[]
}

export type BookDiscoveryMode = 'trending' | 'subject' | 'author'
export type BookTrendingPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface BookDiscoveryInput {
  mode: BookDiscoveryMode
  period: BookTrendingPeriod
  subject?: string
  /** The author's name, for `author` mode: the works Open Library credits to them. */
  author?: string
  page: number
  pageSize: number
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

export interface MusicTrackSearchItem {
  mediaKey: string
  provider: 'musicbrainz'
  resourceType: 'recording'
  recordingMbid: string | null
  releaseMediaKey: string
  releaseMbid: string
  title: string
  artist: string | null
  artists: MusicArtistCredit[]
  albumTitle: string | null
  coverArt: MusicCoverArt
  durationMs: number | null
  isrcs: string[]
  scoreLabel: string | null
}

export type MusicSearchItem = MusicAlbumSearchItem | MusicTrackSearchItem

export type MusicDiscoveryMode = 'popular' | 'genre'
export type MusicDiscoveryRange = 'week' | 'month' | 'year' | 'all_time'
export type MusicChartType = 'albums' | 'tracks'
export type MusicGenre = 'rock' | 'jazz' | 'electronic' | 'hip-hop' | 'classical' | 'pop' | 'metal'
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

export interface MusicDiscoveryInput {
  mode: MusicDiscoveryMode
  range: MusicDiscoveryRange
  chartType: MusicChartType
  genre?: MusicGenre
  releaseType: MusicReleaseType
  year?: string
  page: number
  pageSize: number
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

/**
 * A song, album or artist of a music service by its id there, with the MusicBrainz ids AirMeta
 * matched it to, or null while MusicBrainz does not know it.
 */
export interface MusicSourceItem {
  source: MusicIdSource
  type: MusicIdType
  id: string
  musicbrainz: { recording: string | null; releaseGroup: string | null; artist: string | null } | null
  /** Its title (an artist's name) and artist as the source names them, when AirMeta knows them. */
  title: string | null
  artist: string | null
  /** Its page on the source. */
  sourceUrl: string
}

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

/** An album the drive holds (Music → Library). */
export interface LibraryAlbum {
  /** The MusicBrainz release group, `musicbrainz:release-group:<mbid>`. */
  mediaKey: string
  title: string
  artist: string | null
  /** `musicbrainz:artist:<mbid>`, when MusicBrainz credits one. */
  artistKey: string | null
  releaseYear: string | null
  coverUrl: string | null
  genres: string[]
  trackCount: number
  /** How many tracks its release lists, so the drive's share of it shows; 0 when none was read. */
  listedTrackCount: number
  durationMs: number
  /** The audio formats of its files, such as `flac`. */
  formats: string[]
  addedAt: string
}

/** An artist with albums in the drive. */
export interface LibraryArtist {
  /** `musicbrainz:artist:<mbid>`, or null for an artist MusicBrainz does not credit. */
  artistKey: string | null
  name: string
  albumCount: number
  trackCount: number
  coverUrl: string | null
}

/** A track the drive holds, playable in the browser through its stream address. */
export interface LibraryTrack {
  id: string
  albumKey: string
  albumTitle: string
  artist: string | null
  artistKey: string | null
  coverUrl: string | null
  discNumber: number
  trackNumber: number | null
  title: string
  /** `musicbrainz:recording:<mbid>`, when the file matched a listed track. */
  recordingKey: string | null
  durationMs: number | null
  format: string
  /** A lossless file's bit depth and sample rate, when its release names them. */
  bitDepth: number | null
  sampleRateHz: number | null
  sizeBytes: number
  addedAt: string
  streamUrl: string
}

export interface LibraryAlbumDetails {
  album: LibraryAlbum
  tracks: LibraryTrack[]
}

/** The two formats a book can be held in: read in the browser, or listened to in the mini player. */
export const BOOK_FORMATS = ['ebook', 'audiobook'] as const
export type BookFormat = (typeof BOOK_FORMATS)[number]

/** Where a member is in one format of a book. */
export interface BookProgress {
  format: BookFormat
  /** The file the position is in. */
  fileId: string
  /** Ebook: an EPUB CFI, or `page:<n>` in a PDF. Audiobook: the second in the file. */
  location: string
  /** 0–1 through the whole book. */
  fraction: number
  /** The chapter the position is in, as the reader or player names it. */
  chapter: string | null
  updatedAt: string
}

/** A book the drive holds (Books → Library), with the member's own progress per format. */
export interface LibraryBook {
  authorRefs?: BookAuthorRef[]
  authorIds?: string[]
  mediaKey: string
  title: string
  authors: string[]
  firstPublishYear: number | null
  coverUrl: string | null
  subjects: string[]
  formats: BookFormat[]
  progress: BookProgress[]
  addedAt: string
}

/** A file of a held book: an ebook file to read or download, or one part of an audiobook. */
export interface LibraryBookFile {
  id: string
  format: BookFormat
  /** `epub`, `pdf`, `mobi`, `m4b`, `mp3`… */
  fileFormat: string
  /** An audiobook part's position; null for an ebook file. */
  partNumber: number | null
  title: string
  fileName: string
  sizeBytes: number
  /** Opens the file for the reader or the audio player (byte ranges allowed). */
  contentUrl: string
  /** The same file as an attachment, to save. */
  downloadUrl: string
}

export interface LibraryBookDetails {
  book: LibraryBook
  files: LibraryBookFile[]
}

export interface BookProgressInput {
  fileId: string
  location: string
  fraction: number
  chapter?: string | null
}

/** The colours a highlight in a book can take. */
export const BOOK_ANNOTATION_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const
export type BookAnnotationColor = (typeof BOOK_ANNOTATION_COLORS)[number]

/** A passage a member marked in an ebook file, with the note they wrote on it, if any. */
export interface BookAnnotation {
  id: string
  fileId: string
  /** Where the passage is: an EPUB CFI range, or `page:<n>` in a PDF. */
  location: string
  /** The words marked, as they read in the book. */
  quote: string
  color: BookAnnotationColor
  note: string | null
  /** The chapter the passage is in, as the reader names it. */
  chapter: string | null
  createdAt: string
  updatedAt: string
}

export interface BookAnnotationInput {
  location: string
  quote: string
  color: BookAnnotationColor
  note?: string | null
  chapter?: string | null
}

/** A merge patch of an annotation: its colour, or its note (null takes the note off). */
export interface BookAnnotationPatch {
  color?: BookAnnotationColor
  note?: string | null
}

export interface CatalogAlbumEdition extends MusicAlbumSearchItem {
  relatedAlbums?: MusicArtistDetails['albums']
  resourceType: 'release'
  albumMediaKey: string
  aliases: MusicAlias[]
  formats: string[]
  barcode: string | null
  status: string | null
  discs: MusicMedium[]
  links: Record<string, string>
}

export interface CatalogAlbum extends MusicAlbumSearchItem {
  degraded?: boolean
  relatedAlbums?: MusicArtistDetails['albums']
  resourceType: 'release-group'
  aliases: MusicAlias[]
  preferredEdition: CatalogAlbumEdition | null
  links: Record<string, string>
}

export interface MediaGenre {
  id: number
  name: string
}

export type LibraryMediaInput = Pick<MediaSearchItem, 'id' | 'kind'>

export interface ReadingPreview {
  title: string
  coverUrl: string | null
}

export interface LibraryResourceInput {
  mediaKey: string
  kind: LibraryKind
  readingPreview?: ReadingPreview
}

export type LibraryResourceStatus = 'saved' | 'watched'
export type LibraryResourceStateInput = LibraryResourceInput & { status?: LibraryResourceStatus }

/** A member's marks on a work they saved or watched (read, for a book). */
export interface LibraryMarks {
  mediaKey: string
  /** The work's item in the catalog. */
  libraryItemId: string
  savedAt: string | null
  watchedAt: string | null
  updatedAt: string
  /** The library holds the work. */
  held: boolean
}

/** An album or a book on a member's Saved, with its card. */
export interface LibraryWorkCard {
  kind: 'music' | 'book'
  title: string
  /** An album's artists, a book's authors. */
  creators: string[]
  coverUrl: string | null
  releaseYear: string | null
}

/** A work on a member's Saved: a film or series with its TMDB card, or an album or book with its own. */
export type LibraryMediaItem = (MediaSearchItem & LibraryMarks) | (LibraryWorkCard & LibraryMarks)

export type LibraryFilterKind = LibraryKind | 'all'
export type LibraryFilterStatus = 'all' | 'saved' | 'unwatched' | 'watched'
export const LIBRARY_MARK_ORDERS = ['savedAt desc', 'savedAt asc', 'watchedAt desc', 'watchedAt asc'] as const

export type ReadingCard = { kind: 'book' } & Pick<
  BookDetails,
  'title' | 'coverUrl' | 'authors' | 'authorRefs' | 'authorIds' | 'firstPublishYear'
>

export interface LibraryStateItem {
  mediaKey: string
  id: number | null
  kind: LibraryKind
  savedAt: string | null
  watchedAt: string | null
  updatedAt: string
  readingCard?: ReadingCard
  heldBook?: LibraryBook
}

export interface LibraryPageInput {
  page: number
  pageSize: number
  language?: string
  kind?: LibraryFilterKind
  status?: LibraryFilterStatus
  onlyInLibrary?: boolean
  orderBy?: (typeof LIBRARY_MARK_ORDERS)[number]
}

export interface LibraryMediaPage {
  items: LibraryMediaItem[]
  page: number
  pageSize: number
  totalResults: number
  totalPages: number
}

export type ConnectorKind = string
export type ConnectorCapability = 'library.import' | 'music.playlists.read' | 'music.tracks.download'
export type ConnectorAuthMode = string
/** Whether a member's connected account still works. */
export const CONNECTOR_STATUSES = ['connected', 'reauth_required', 'error'] as const
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number]

/** Whether an instance music source's sign-in still works (Admin › Indexers › Music sources). */
export const MUSIC_SOURCE_STATUSES = ['connected', 'reauth_required', 'error'] as const
export type MusicSourceStatus = (typeof MUSIC_SOURCE_STATUSES)[number]

/**
 * What a sign-in attempt signs in. Only an administrator's music source signs in now: members link
 * a public profile instead, and their earlier sign-in attempts were dropped.
 */
export const CONNECTOR_LOGIN_PURPOSES = ['connector', 'music_source'] as const
export type ConnectorLoginPurpose = (typeof CONNECTOR_LOGIN_PURPOSES)[number]

/**
 * A music service account the administrator signed in once for the whole instance. Its account
 * fetches every song a request, an album or a member's Download takes from that service.
 */
export interface MusicSourceSummary {
  id: string
  platform: string
  externalAccountId: string
  displayName: string
  avatarUrl: string | null
  status: MusicSourceStatus
  enabled: boolean
  /** Lower is searched first. */
  priority: number
  healthMessage: string | null
  healthCheckedAt: string | null
  createdAt: string
  updatedAt: string
}

/** A music service an administrator can sign in as a music source, and how. */
export interface MusicSourcePlatformSummary {
  platform: string
  authModes: ConnectorAuthMode[]
}

export interface MusicSourceSignIn {
  attempt: ConnectorLoginAttempt
  source: MusicSourceSummary | null
}

export interface MusicSourceHealthCheck {
  status: MusicSourceStatus
  message: string | null
  checkedAt: string
}

/**
 * A public profile on a music service. A member links theirs in Settings › Imports, with no
 * sign-in, and its public playlists sync.
 */
export interface MusicProfileSummary {
  platform: string
  profileId: string
  displayName: string
  avatarUrl: string | null
}

/** Links a member's public profile on a music service, such as `{ kind: 'netease', profileId: '32953014' }`. */
export interface MusicProfileConnectorInput {
  kind: string
  profileId: string
}

export interface DoubanConnectorInput {
  profileId: string
  enabled: boolean
  requestPolicy?: ImportPolicy
}

export interface LibraryImportSyncResult {
  capability: 'library.import'
  scanned: number
  imported: number
  saved: number
  watched: number
  unmatched: number
  /** Films AirMeta is still matching; the account is read again within the hour. */
  pending: number
  /** Requests started for new titles under the source's `request` policy (absent on older results). */
  requested?: number
}

/**
 * What an import source does with a title newly added to it (settings.html › Imports): only
 * save it, or save it and request it too. Watched titles are never requested.
 */
export const IMPORT_POLICIES = ['save', 'request'] as const
export type ImportPolicy = (typeof IMPORT_POLICIES)[number]

export interface MusicPlaylistSyncResult {
  capability: 'music.playlists.read'
  playlists: number
  selectedPlaylists: number
  tracks: number
}

export type ConnectorSyncResult = LibraryImportSyncResult | MusicPlaylistSyncResult

export type ConnectorSyncJobStatus = 'queued' | 'running' | 'completed' | 'failed'

export interface ConnectorSyncJobSummary {
  id: string
  connectorId: string
  status: ConnectorSyncJobStatus
  result: ConnectorSyncResult | null
  error: string | null
  createdAt: string
  startedAt: string | null
  completedAt: string | null
}

/** A playlist a member's music connector offers, as its service listed it at the last sync. */
export interface ConnectorPlaylist {
  /** Its id in Airkino, kept while the service lists it; a member chooses it by this. */
  id: string
  externalId: string
  title: string
  description: string | null
  coverUrl: string | null
  ownerName: string | null
  trackCount: number
  /** Epoch ms. */
  remoteUpdatedAt: number | null
}

export interface ConnectorSummary {
  id: string
  kind: ConnectorKind
  displayName: string
  avatarUrl: string | null
  externalAccountId: string
  authModes: ConnectorAuthMode[]
  capabilities: ConnectorCapability[]
  status: ConnectorStatus
  enabled: boolean
  lastSyncedAt: string | null
  lastError: string | null
  lastResult: ConnectorSyncResult | null
  /** Film and series importers only (Douban, Trakt): what happens to newly added titles. */
  requestPolicy: ImportPolicy | null
  /** Film and series importers only: how many titles they keep saved and watched. */
  imported: { saved: number; watched: number } | null
  createdAt: string
  updatedAt: string
}

/** Where a sign-in attempt stands: waiting for the member, signed in, or given up. */
export const CONNECTOR_LOGIN_STATUSES = ['pending', 'connected', 'expired'] as const
export type ConnectorLoginStatus = (typeof CONNECTOR_LOGIN_STATUSES)[number]

export interface ConnectorAuthField {
  name: string
  type: 'text' | 'password'
  required: boolean
}

export type ConnectorAuthChallenge =
  | {
      type: 'qr'
      url: string
      purpose: 'login' | 'verification'
      progress: 'waiting_scan' | 'waiting_confirmation'
      expiresAt: string
    }
  | {
      type: 'form'
      action: string
      fields: ConnectorAuthField[]
      expiresAt: string
    }
  | {
      type: 'redirect'
      url: string
      expiresAt: string
    }
  | {
      /** OAuth device flow (Trakt): enter `userCode` at `url`. */
      type: 'device'
      url: string
      userCode: string
      /** Seconds to wait between checks. */
      interval: number
      expiresAt: string
    }

export interface ConnectorLoginAttempt {
  id: string
  kind: ConnectorKind
  method: ConnectorAuthMode
  status: ConnectorLoginStatus
  challenge: ConnectorAuthChallenge | null
  expiresAt: string
}

export interface ConnectorProviderSummary {
  kind: ConnectorKind
  authModes: ConnectorAuthMode[]
  capabilities: ConnectorCapability[]
}

/** A member's list of songs: a playlist synced from a music connector, or their liked songs. */
export type MusicCollectionKind = 'playlist' | 'favorites'
export type MusicCollectionProvider = string
export type MusicReleaseKind =
  | 'album'
  | 'single'
  | 'ep'
  | 'compilation'
  | 'soundtrack'
  | 'live'
  | 'broadcast'
  | 'other'
  | 'unknown'
export const MUSIC_DOWNLOAD_STATUSES = ['available', 'unavailable', 'unknown'] as const
export type MusicDownloadStatus = (typeof MUSIC_DOWNLOAD_STATUSES)[number]
export const MUSIC_AVAILABILITY_REASONS = [
  'membership_required',
  'purchase_required',
  'trial_only',
  'region_restricted',
  'removed_or_unlicensed',
  'authentication_required',
  'risk_control',
  'rate_limited',
  'provider_unavailable',
  'provider_error',
  'malformed_response',
] as const
export type MusicAvailabilityReason = (typeof MUSIC_AVAILABILITY_REASONS)[number]
/** A member's request for a playlist song's MusicBrainz recording, and where it stands. */
export interface MusicTrackRequest {
  id: string
  stage: RequestStage
}

/** A synced playlist's automatic requests: whether its matched songs are requested as the member. */
export interface MusicAutomaticRequests {
  enabled: boolean
  /** When the playlist's songs were last checked for requests. */
  checkedAt: string | null
}

export interface MusicCollectionSummary {
  id: string
  kind: MusicCollectionKind
  provider: MusicCollectionProvider
  externalId: string
  title: string
  description: string | null
  coverUrl: string | null
  ownerName: string | null
  trackCount: number
  libraryAddedAt: string | null
  remoteUpdatedAt: string | null
  lastSyncedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface MusicLibraryRelease {
  id: string
  provider: string
  externalId: string
  title: string
  artists: string[]
  releaseDate: string | null
  releaseType: MusicReleaseKind
  providerReleaseType: string | null
  coverUrl: string | null
  discNumber: number | null
  trackNumber: number | null
}

/** Whether a connector's song is tied to MusicBrainz: matched, not found there, or not looked up yet. */
export type MusicBrainzMatchStatus = 'matched' | 'not_found' | 'pending'

export interface MusicBrainzMatch {
  status: MusicBrainzMatchStatus
  /** `musicbrainz:recording:<mbid>` once matched. */
  recordingKey: string | null
  /** `musicbrainz:release-group:<mbid>`, the album the song is filed under, once matched. */
  albumKey: string | null
}

export interface MusicLibraryTrack {
  id: string
  provider: string
  externalId: string
  mediaKey: string
  title: string
  artists: string[]
  release: MusicLibraryRelease | null
  coverUrl: string | null
  durationMs: number | null
  isrcs: string[]
  musicbrainz: MusicBrainzMatch
  downloadStatus: MusicDownloadStatus
  downloadReason: MusicAvailabilityReason | null
  downloadProviderCode: string | null
  downloadCheckedAt: string | null
  position: number
  addedAt: string | null
  /** The library holds the song: its MusicBrainz track, or the one a connector's song was matched to. */
  held: boolean
  /** The member's request for the song's MusicBrainz recording, once it is matched and requested. */
  request: MusicTrackRequest | null
}

export type MusicFavoriteTrackInput = Omit<
  MusicLibraryTrack,
  | 'id'
  | 'position'
  | 'addedAt'
  | 'downloadStatus'
  | 'downloadReason'
  | 'downloadProviderCode'
  | 'downloadCheckedAt'
  | 'request'
  | 'musicbrainz'
  | 'held'
>

export interface MusicCollectionDetails extends MusicCollectionSummary {
  tracks: MusicLibraryTrack[]
  automaticRequests: MusicAutomaticRequests
}

export type MusicDownloadQuality = 'standard' | 'exhigh' | 'lossless' | 'hires'

export interface MusicAutomaticRequestsResult {
  automaticRequests: MusicAutomaticRequests
  /** Songs requested now. */
  requested: number
  /** Songs not matched to MusicBrainz, which are not requested. */
  unmatched: number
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

/** Slower title details loaded after the main view: collection, director's films, ratings and fallback artwork. */
export interface MediaExtras {
  collection: MediaCollection | null
  directorFilms: MediaSearchItem[]
  externalRatings: MediaExternalRating[]
  /** Better logo resolved from original-language TMDB images or fanart.tv, omitted when core's stays. */
  logoUrl?: string
  /** Localized title override (such as Bangumi's Chinese name for an anime), omitted when unchanged. */
  title?: string
}

export type DownloadSearchTarget = 'music' | 'ebook' | 'audiobook'

export interface IndexerSearchItem {
  id: string
  resourceRef?: string
  resourceRefExpiresAt?: string
  downloadTarget: DownloadSearchTarget | null
  title: string
  fileName: string | null
  indexer: string
  size: number | null
  seeders: number | null
  leechers: number | null
  files: number | null
  protocol: string | null
  publishDate: string | null
  downloadUrl: string | null
  magnetUrl: string | null
  infoUrl: string | null
  infoHash: string | null
  categories: string[]
  categoryIds: number[]
  indexerFlags: string[]
  imdbId: number | null
  tmdbId: number | null
  tvdbId: number | null
}

export interface Torrent {
  id: string
  mediaKey?: string
  expiresAt?: string
  title: string
  size: number | null
  publishDate: string | null
  quality: {
    resolution: '2160p' | '1080p' | '720p' | '480p' | '360p' | 'other'
    source: string
    codec: string | null
    hdr: string | null
    audio: string | null
    tier: 'excellent' | 'good' | 'watchable' | 'poor' | 'unknown'
    warnings: Array<'lowQualitySource' | 'screenerSource'>
  }
  availability: {
    tier: 'high' | 'medium' | 'low' | 'none' | 'unknown'
  }
  links: {
    self: string
  }
  resourceRef?: string
  resourceRefExpiresAt?: string
}

export interface TorrentFull extends Torrent {
  indexer: string
  downloadTarget: DownloadSearchTarget | null
  fileName: string | null
  seeders: number | null
  leechers: number | null
  files: number | null
  sourceType: 'magnet' | 'torrent_url'
  infoUrl: string | null
  categories: string[]
  categoryIds: number[]
  indexerFlags: string[]
  imdbId: number | null
  tmdbId: number | null
  tvdbId: number | null
}

export const INDEXER_KINDS = ['prowlarr', 'knaben', 'jackett', 'torznab', 'yts', 'torrentscsv', 'subsplease'] as const
export type IndexerKind = (typeof INDEXER_KINDS)[number]
/** A check of an indexer: a health probe, or a search fulfilment ran. */
export const INDEXER_CHECK_KINDS = ['probe', 'search'] as const
export type IndexerCheckKind = (typeof INDEXER_CHECK_KINDS)[number]
export const DEFAULT_KNABEN_ENDPOINT = 'https://api.knaben.org/v1'

/** What an indexer is searched for when a request is fulfilled. */
export const INDEXER_MEDIA_KINDS = ['video', 'music', 'book'] as const
export type IndexerMediaKind = (typeof INDEXER_MEDIA_KINDS)[number]

export interface IndexerSummary {
  id: string
  description: string | null
  kind: IndexerKind
  endpoint: string
  enabled: boolean
  /** @deprecated All indexers are user-configured. Always false. */
  builtIn: boolean
  /** Lower is searched first. */
  priority: number
  mediaKinds: IndexerMediaKind[]
  healthStatus: 'unknown' | 'online' | 'offline'
  healthMessage: string | null
  healthCheckedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface IndexerDetails extends IndexerSummary {
  credentials: Record<string, string>
  options: Record<string, string>
}

export interface IndexerHealth {
  status: 'unknown' | 'online' | 'offline'
  message: string | null
  checkedAt: string | null
}

export interface IndexerInput {
  description?: string
  kind: IndexerKind
  endpoint: string
  credentials: Record<string, string>
  options: Record<string, string>
  enabled: boolean
  priority?: number
  mediaKinds?: IndexerMediaKind[]
}

/** One health probe in an indexer's history. */
export interface IndexerCheck {
  checkedAt: string
  ok: boolean
  latencyMs: number
  message: string | null
}

/** An indexer's last day of health probes and its last week of fulfilment searches. */
export interface IndexerActivity {
  indexerId: string
  checks: IndexerCheck[]
  /** Average latency of the successful probes in the history, in milliseconds. */
  averageLatencyMs: number | null
  /** Since when the indexer has been failing, when its latest probes failed. */
  failingSince: string | null
  /** Requests fulfilled with a release from this indexer in the last 7 days. */
  requestsFoundThisWeek: number
  /** Average results per fulfilment search in the last 7 days. */
  averageResults: number | null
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

/** Every provider the Sources tab shows a live sample for. */
export const METADATA_SAMPLE_PROVIDERS = [
  'airmeta',
  'tmdb',
  'musicbrainz',
  'openlibrary',
  'omdb',
  'fanart',
  'mdblist',
  'bangumi',
  'tvmaze',
  'anizip',
  'doubanbook',
] as const
export type MetadataSampleProvider = (typeof METADATA_SAMPLE_PROVIDERS)[number]

/** One item read just now through a provider's current settings, or why the read failed. */
export type MetadataSample =
  | {
      ok: true
      provider: MetadataSampleProvider
      title: string
      subtitle: string | null
      imageUrl: string | null
      attributionUrl?: string
      /** `poster` is 2:3, `square` a cover, `logo` a wide transparent title art. */
      imageShape: 'poster' | 'square' | 'logo'
      /** The connection the read went through, for a primary source. */
      connection: MediaSourceConnection | null
      language: string | null
      latencyMs: number
    }
  | { ok: false; pending?: true; provider: MetadataSampleProvider; message: string; latencyMs: number }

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

/** A member's own display language for titles; null takes the instance's default. */
export interface MemberMetadataPreferences {
  language: MetadataLanguage | null
}

/** TMDB's statuses for a series that still airs or will: new episodes are still to come. */
export const AIRING_SERIES_STATUSES: readonly string[] = ['Returning Series', 'In Production', 'Planned', 'Pilot']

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

export interface SaveTarget {
  url: string
}

export const DOWNLOADER_KINDS = ['airkino_agent', 'airkino_cloud'] as const
export type DownloaderKind = (typeof DOWNLOADER_KINDS)[number]
/** The downloader kinds that run on a joined node and speak the downloader task protocol. */
export const NODE_DOWNLOADER_KINDS: readonly DownloaderKind[] = ['airkino_agent', 'airkino_cloud']
/** The downloader kinds an administrator can add; the hosted one comes only from the license. */
export const ADMIN_DOWNLOADER_KINDS = ['airkino_agent'] as const satisfies readonly DownloaderKind[]
/** The one downloader kind the license sync creates and removes; administrators cannot change it. */
export const HOSTED_DOWNLOADER_KIND = 'airkino_cloud' satisfies DownloaderKind
export type DownloadSourceType = 'http' | 'magnet' | 'torrent_url'

export const STORAGE_KINDS = ['s3', 'zpan', 'google_drive', 'onedrive'] as const
export type StorageKind = (typeof STORAGE_KINDS)[number]

export const HEALTH_STATUSES = ['unknown', 'online', 'offline'] as const
export type HealthStatus = (typeof HEALTH_STATUSES)[number]

export const DOWNLOAD_UPLOAD_STATUSES = ['open', 'completed', 'canceled'] as const
export type DownloadUploadStatus = (typeof DOWNLOAD_UPLOAD_STATUSES)[number]

/** What every user may see of a shared storage. */
export interface StorageChoice {
  id: string
  name: string
  kind: StorageKind
  isDefault: boolean
  isEnabled: boolean
  healthStatus: HealthStatus
}

/** The administrator's view of a shared storage. */
export interface StorageSummary extends StorageChoice {
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  capacityBytes: number | null
  forcePathStyle: boolean
  credentialsConfigured: boolean
  healthMessage: string | null
  healthCheckedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface StorageCredentialsInput {
  accessKeyId?: string
  secretAccessKey?: string
  sessionToken?: string
  /** ZPan: the sealed authorization the ZPan authorize flow hands the storage form. */
  authorization?: string
  clientId?: string
  clientSecret?: string
  refreshToken?: string
  tenantId?: string
  tokenEndpoint?: string
}

export interface StorageInput {
  name: string
  kind: StorageKind
  endpoint?: string
  bucket?: string
  region?: string
  prefix?: string | null
  capacityBytes?: number | null
  forcePathStyle?: boolean
  isDefault?: boolean
  isEnabled?: boolean
  credentials: StorageCredentialsInput
}

export interface StoragePatch {
  name?: string
  endpoint?: string
  bucket?: string
  region?: string
  prefix?: string | null
  capacityBytes?: number | null
  forcePathStyle?: boolean
  isDefault?: boolean
  isEnabled?: boolean
  credentials?: Partial<StorageCredentialsInput> | null
}

export interface StorageHealth {
  status: HealthStatus
  message: string | null
  checkedAt: number | null
}

export interface DownloadUploadPartGrant {
  partNumber: number
  url: string
  method: 'PUT'
  expiresAt: number
  headers?: Record<string, string>
  offset?: number
  length?: number
}

export interface DownloadUploadSession {
  id: string
  downloadId: string
  storageId: string
  objectKey: string
  fileName: string
  contentType: string | null
  fileIdx: number | null
  totalBytes: number
  partSizeBytes: number
  partCount: number
  status: DownloadUploadStatus
  resultEtag: string | null
  expiresAt: number
  completedAt: number | null
  canceledAt: number | null
  createdAt: number
  updatedAt: number
  parts?: DownloadUploadPartGrant[]
  /** Set for a storage that takes the file as one resumable upload: send the bytes in order to `uploadUrl`. */
  uploadMode?: 'content_range'
  uploadUrl?: string
}

interface LocalDownloadBase {
  id: string
  expiresAt: string
  links: { self: string }
}

export type LocalDownload = LocalDownloadBase &
  ({ kind: 'magnet'; href: string } | { kind: 'file'; href: string; filename: string; mediaType: string })

/** What every user may see of a shared downloader: enough to choose it for a download. */
export interface DownloaderChoice {
  id: string
  description: string | null
  kind: DownloaderKind
  supportedSourceTypes: DownloadSourceType[]
  enabled: boolean
  healthStatus: 'unknown' | 'online' | 'offline'
}

/** The administrator's view of a shared downloader. */
export interface DownloaderSummary extends DownloaderChoice {
  endpoint: string
  healthMessage: string | null
  healthCheckedAt: string | null
  /** The node whose key is bound to this downloader, or null before a node joins. */
  node: DownloaderNode | null
  /**
   * The downloader still accepts a legacy agent token and has no node key: its
   * agent needs an update, which exchanges the token for a node key.
   */
  usesLegacyToken: boolean
  /** For the hosted downloader: the attachment the cloud's hosted-download service holds for it. */
  attachment?: HostedAttachment
  /** What the downloader is doing and has done lately; listed for administrators. */
  activity?: DownloaderActivity
  createdAt: string
  updatedAt: string
}

/** A downloader's work: what runs on it now and what it downloaded in the last 7 days. */
export interface DownloaderActivity {
  /** Downloads on it that started and have not finished. */
  activeCount: number
  /** Downloads waiting for it, or for any node, to start them. */
  unfinishedCount: number
  /** The combined download speed of its running downloads. */
  downloadBps: number
  /** Bytes its downloads fetched that were active in the last 7 days. */
  weekBytes: number
}

export const HOSTED_ATTACHMENT_STATUSES = ['pending', 'joined', 'failed'] as const
export type HostedAttachmentStatus = (typeof HOSTED_ATTACHMENT_STATUSES)[number]

export interface HostedAttachment {
  attachmentId: string
  status: HostedAttachmentStatus
  error?: string
  /** The ids of the nodes the cloud joined to the attachment (ADR 0014). */
  nodes?: string[]
  /** How many nodes the cloud wants joined to the attachment. */
  nodesWanted?: number
}

/**
 * Why a hosted download waits in the cloud's queue (ADR 0014): the account runs as many tasks as
 * its `hosted_download.concurrent_tasks`, or the cloud's node pool has no room.
 */
export const HOSTED_QUEUE_REASONS = ['account-limit', 'pool-full'] as const
export type HostedQueueReason = (typeof HOSTED_QUEUE_REASONS)[number]

/** The cloud service that gives an instance the hosted downloader. */
export const HOSTED_DOWNLOAD_SERVICE = 'hosted_download'

/** Why a download on the hosted downloader failed when the license stopped granting it. */
export const ENTITLEMENT_ENDED_ERROR = 'entitlement_ended'

/** The administrator's view of this instance's license (ADR 0008 Contract 5). */
export interface InstanceLicense {
  /** The cloud's id for this instance, once it has registered. */
  instanceId?: string
  /** The cloud account the instance belongs to; absent while it is not connected (ADR 0011). */
  account?: { id: string; name: string }
  /** The cloud services the account may use, with their effective limits; a missing limit is unlimited. */
  services: CloudServiceGrant[]
  /** The license the last sync returned; absent for an instance without one. */
  license?: {
    id: string
    edition: string
    status: string
    entitlements: string[]
    limits: Record<string, number>
  }
  /** Why the cloud last refused to attach the hosted node; absent once it attaches. */
  hostedRefusal?: HostedRefusal
  /** Why provisioning the hosted node last failed, other than a refusal; absent once it attaches. */
  hostedFailure?: HostedFailure
  /** Where the administrator manages the account and its instances in the cloud; null until a sync names it. */
  manageUrl: string | null
  syncedAt?: string
}

/** A cloud service the instance's account may use (ADR 0011). */
export interface CloudServiceGrant {
  key: string
  limits: Record<string, number>
}

/** What an administrator starting a claim is shown: the code to approve in the cloud, and where. */
export interface InstanceClaim {
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresAt: string
}

/** Why the cloud refuses the hosted-download attachment (ADR 0011). */
export const HOSTED_REFUSALS = ['account-required', 'quota-exhausted'] as const
export type HostedRefusal = (typeof HOSTED_REFUSALS)[number]

/** Why provisioning the hosted-download attachment failed, other than the cloud refusing it. */
export const HOSTED_FAILURES = ['cloud-unavailable', 'cloud-unauthorized', 'instance-claimed', 'attach-failed'] as const
export type HostedFailure = (typeof HOSTED_FAILURES)[number]

export interface DownloaderNode {
  keyThumbprint: string
  nodeName: string | null
  joinedAt: string
  agentVersion: string | null
  /** The node's `GOOS/GOARCH`, such as `linux/amd64`, when it reported one. */
  platform: string | null
  /** When the node was last heard from, as its session opened or closed. */
  lastSeenAt: string | null
}

/** A one-time code a node joins a downloader with; `<instanceUrl>#<joinCode>` is the join token. */
export interface DownloaderJoinCode {
  joinCode: string
  instanceUrl: string
  expiresAt: string
}

/** An Ed25519 public key as a JWK. */
export interface NodePublicKey {
  kty: 'OKP'
  crv: 'Ed25519'
  x: string
}

interface DownloaderJoinNode {
  nodePublicKey: NodePublicKey
  nodeName?: string
  agentVersion?: string
  platform?: string
}

/**
 * A node joins with a join code, or, to migrate an agent set up before node
 * keys, with its downloader id and agent token (ADR 0007).
 */
export type DownloaderJoinInput =
  | (DownloaderJoinNode & { joinCode: string })
  | (DownloaderJoinNode & { downloaderId: string; agentToken: string })

export interface DownloaderJoinResult {
  downloaderId: string
  sessionUrl: string
  nodeKeyThumbprint: string
}

export interface DownloaderDetails extends DownloaderSummary {
  configuredCredentials: string[]
  options: Record<string, string>
}

export type ConnectionPatch<T> = Omit<Partial<T>, 'credentials' | 'options' | 'description'> & {
  description?: string | null
  credentials?: Record<string, string | null> | null
  options?: Record<string, string | null> | null
}

export interface DownloaderHealth {
  status: 'unknown' | 'online' | 'offline'
  message: string | null
  checkedAt: string | null
}

export interface DownloaderInput {
  description?: string
  kind: DownloaderKind
  endpoint: string
  credentials: Record<string, string>
  options: Record<string, string>
  enabled: boolean
}

export type DownloadTaskStatus = DownloadStatus

export interface DownloadTaskSummary {
  id: string
  downloaderId: string
  downloaderName: string
  downloaderKind: DownloaderKind
  sourceType: 'http' | 'magnet' | 'torrent_url'
  sourceUri: string
  name: string
  targetFolder: string
  category: string | null
  tags: string[]
  status: DownloadTaskStatus
  stage?: 'downloading' | 'uploading' | null
  downloadedBytes: number
  storageUploadedBytes: number
  totalBytes: number | null
  downloadBps: number
  storageUploadBps: number
  errorMessage: string | null
  outputObjectId?: string | null
}

export interface DownloadTaskPage {
  items: DownloadTaskSummary[]
  total: number
  page: number
  pageSize: number
}

export interface DownloadSummary extends Omit<DownloadTaskSummary, 'sourceUri' | 'downloaderKind'> {
  media?: MediaSearchItem
  downloaderKind: DownloaderKind | null
  /** Why a hosted download waits in the cloud's queue, while its status is `queued`. */
  queueReason?: HostedQueueReason
  /** Whether it can be paused now (it runs on its node) or resumed (it is paused). */
  managementSupported: boolean
  monitoringSupported: boolean
  submissionRecoverySupported: boolean
  pollingRequired: boolean
  resourceKey: string
  resourceKind: 'search_result' | 'music_track'
}

/** A video file of a download that a player can open, while it downloads or once it is archived. */
export interface DownloadFile {
  fileIdx: number
  path: string
  sizeBytes: number
  links: { stream: string }
}

export interface DownloadPage {
  items: DownloadSummary[]
  total: number
  page: number
  pageSize: number
}

export interface CreateDownloadInput {
  downloaderId: string
  uri: string
  sourceType: DownloadSourceType
  title?: string
  category?: string
  targetSubdirectory?: string
  tags?: string[]
}

export interface CreateDownloadResult {
  downloaderId: string
  status: 'queued' | 'submitted'
  downloadRecordId?: string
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

/** The longest range one calendar request may cover, in days. */
export const CALENDAR_MAX_RANGE_DAYS = 62
/** The lifecycle of a request: a user asks, an administrator approves or rejects, a linked download completes it. */
export const REQUEST_STATUSES = ['pending', 'approved', 'completed', 'rejected'] as const

/** Groups of requests the lists filter by, besides their status. */
/** `authors`: the live follows of book authors. */
export const REQUEST_LIST_GROUPS = ['active', 'attention'] as const
export type RequestListGroup = (typeof REQUEST_LIST_GROUPS)[number]

/** A release found for a request, judged by the fulfilment rules (administrators). */
export interface RequestRelease {
  id: string
  title: string
  magnetUrl: string | null
  infoHash: string | null
  quality: string | null
  source: string | null
  hdr: string | null
  codec: string | null
  sizeBytes: number | null
  seeders: number | null
  indexer: string
  accepted: boolean
  rejection: string | null
  browserPlayable: boolean
}

/** Why an approved request has no download yet: no release passes the rules, or one could not start. */
export const REQUEST_FULFILMENT_STATES = ['waiting', 'failed'] as const
/**
 * What a member can follow for new works (ADR 0022): an artist's albums, an author's books, a
 * series' seasons.
 */
export const SUBSCRIPTION_SUBJECTS = ['artist', 'author', 'series'] as const
export type SubscriptionSubject = (typeof SUBSCRIPTION_SUBJECTS)[number]
/** A follow tells the member of new works (`notify`), or requests them as the member (`auto`). */
export const SUBSCRIPTION_MODES = ['notify', 'auto'] as const
export type SubscriptionMode = (typeof SUBSCRIPTION_MODES)[number]
/** Which works an automatic artist or author follow requests: those out from the day of the follow, or every one. */
export const SUBSCRIPTION_SCOPES = ['new', 'all'] as const
export type SubscriptionScope = (typeof SUBSCRIPTION_SCOPES)[number]
/**
 * Where a subscription reads its works from (ADR 0024): a followed artist, author or series, an
 * outside list, a synced playlist, or a connected account's own lists (Douban, Trakt).
 */
export const SUBSCRIPTION_SOURCES = ['artist', 'author', 'series', 'list', 'playlist', 'account'] as const
export type SubscriptionSource = (typeof SUBSCRIPTION_SOURCES)[number]
/**
 * What a subscription does with a work new to it: marks it on the member's list as its source does
 * (`mark`), tells the member of it (`notify`), or also requests it as the member (`request`).
 */
export const SUBSCRIPTION_ACTIONS = ['mark', 'notify', 'request'] as const
export type SubscriptionAction = (typeof SUBSCRIPTION_ACTIONS)[number]
/**
 * What a subscription did with a work: handled with nothing left to do (`seen`), marked watched,
 * requested, passed over as held or asked for already (`skipped`), or chosen for a request the
 * weekly quota held back, asked again at the next check (`waiting`).
 */
export const SUBSCRIPTION_ITEM_STATES = ['seen', 'watched', 'requested', 'skipped', 'waiting'] as const
export type SubscriptionItemState = (typeof SUBSCRIPTION_ITEM_STATES)[number]
/** What a subscription's last check found. */
export interface SubscriptionCheckResult {
  /** Works the source listed. */
  scanned: number
  /** Works new to the subscription. */
  added: number
  saved: number
  watched: number
  requested: number
  /** Entries no work could be found for. */
  unmatched: number
  /** Films AirMeta is still matching, or could not be asked about; checked again within the hour. */
  pending: number
  /** Works the library holds, of those listed. */
  held: number
}

/** Which formats an author follow gets each of their books in. */
export const AUTHOR_FOLLOW_FORMATS = ['ebook', 'audiobook', 'both'] as const
export type AuthorFollowFormat = (typeof AUTHOR_FOLLOW_FORMATS)[number]

/** A member's follow of an artist, an author or a series. */
export interface Subscription {
  id: string
  subject: SubscriptionSubject
  /** The followed artist's, author's or series' media key. */
  subjectKey: string
  mode: SubscriptionMode
  /** An automatic artist or author follow: which works it requests. */
  scope: SubscriptionScope | null
  /** An author follow: the formats each book is got in. */
  bookFormats: AuthorFollowFormat | null
  title: string
  subtitle: string | null
  imageUrl: string | null
  /** New works since the member last looked. */
  newCount: number
  createdAt: string
}

/** Following, or changing a follow. Unset fields keep their value, or take the default on a new follow. */
export interface SubscriptionInput {
  mode?: SubscriptionMode
  scope?: SubscriptionScope
  bookFormats?: AuthorFollowFormat
}
export type RequestFulfilmentState = (typeof REQUEST_FULFILMENT_STATES)[number]

/** Why automatic fulfilment has not started a download, as a code the web translates. */
export const FULFILMENT_MESSAGES = [
  'no-release',
  'not-released',
  'not-aired',
  'no-indexer',
  'indexers-unreachable',
  'no-downloader',
  'no-storage',
  'start-failed',
] as const
export type FulfilmentMessage = (typeof FULFILMENT_MESSAGES)[number]

/** Why the fulfilment rules turn a release down. */
export const REJECTION_REASONS = [
  'no-magnet',
  'wrong-title',
  'wrong-season',
  'excluded-word',
  'too-few-seeders',
  'too-large',
  'tier-not-wanted',
  'dubbed',
  'no-chinese-subtitles',
  'format-not-wanted',
] as const
export type RejectionReason = (typeof REJECTION_REASONS)[number]

/**
 * Where a request stands, as one value: waiting for approval, being searched, waiting for a
 * release, unable to start, downloading, in the library, or not approved.
 */
export const REQUEST_STAGES = [
  'pending',
  'searching',
  'waiting',
  'failed',
  'downloading',
  'completed',
  'rejected',
] as const
export type RequestStage = (typeof REQUEST_STAGES)[number]
export type RequestStatus = (typeof REQUEST_STATUSES)[number]

/** What a user can request: a film, one season of a series, a book or an album. */
export type RequestKind = LibraryKind

export interface RequestDownload {
  id: string
  status: DownloadTaskStatus
  downloadedBytes: number
  totalBytes: number | null
}

export interface RequestSummary {
  id: string
  mediaKey: string
  kind: RequestKind
  seasonNumber: number | null
  /** A book asked for in one format; null for a book asked for whole, and for anything else. */
  bookFormat: BookFormat | null
  title: string
  year: string | null
  imageUrl: string | null
  status: RequestStatus
  /** Where the request stands, in one value. */
  stage: RequestStage
  rejectionReason: string | null
  requester: { id: string; name: string }
  download: RequestDownload | null
  /** The follow that requested it, when one did. */
  subscriptionId: string | null
  /** Why automatic fulfilment has not started a download yet. */
  fulfilmentMessage: FulfilmentMessage | null
  /**
   * With `no-release`: how many releases the last search found, and why the rules turned them
   * down, most common first. Null when the search found nothing or predates this record.
   */
  fulfilmentDetail: { found: number; rejections: RejectionReason[] } | null
  /** When the request is searched again, while it waits. */
  nextSearchAt: string | null
  /** A followed season: when its next episode airs (YYYY-MM-DD). */
  nextAirDate: string | null
  /** The release that fulfils it; administrators only. */
  release?: { title: string; grade: string | null } | null
  createdAt: string
  updatedAt: string
}

/** Whether an indexed media file is a film or an episode of a series. */
export const MEDIA_FILE_MEDIA_TYPES = ['movie', 'series'] as const
export type MediaFileMediaType = (typeof MEDIA_FILE_MEDIA_TYPES)[number]

/** Picture quality read from the release and file names. */
export interface MediaFileQuality {
  /** `2160p`, `1080p`, `720p`, `480p`, `360p`, or `other` when the names do not say. */
  resolution: string
  /** The release source, such as `bluray`, `webdl` or `remux`, or `unknown`. */
  source: string
}

/** A film or episode file archived to a storage, located by its TMDB and IMDb ids. */
export interface MediaFile {
  id: string
  tmdbId: number
  imdbId: string | null
  mediaType: MediaFileMediaType
  seasonNumber: number | null
  episodeNumber: number | null
  storageId: string
  objectKey: string
  fileName: string
  sizeBytes: number
  quality: MediaFileQuality
  createdAt: string
}

/**
 * Where a film, series, season or episode stands for the person asking, most advanced first:
 * `available` (files are in the drive), `downloading` (a download that will bring it is in
 * flight), `requested` (the person's own request is open), `none`.
 */
export const AVAILABILITY_STATES = ['available', 'downloading', 'requested', 'none'] as const
export type AvailabilityState = (typeof AVAILABILITY_STATES)[number]

/**
 * A file's container and codecs as its name states them (the index does not probe files);
 * null where the name says nothing. The web decides from these whether the browser can play it.
 */
export interface MediaFileTech {
  /** `mkv`, `mp4`, `webm`, `avi`, ... */
  container: string | null
  /** `hevc`, `h264`, `av1`, `vp9`, `vc1`, `mpeg2`. */
  videoCodec: string | null
  /** `truehd`, `dts-hd`, `dts`, `eac3`, `ac3`, `flac`, `opus`, `aac`, `mp3`. */
  audioCodec: string | null
  /** `5.1`, `7.1`, `2.0`. */
  audioChannels: string | null
  /** `dv` (Dolby Vision), `hdr10+`, `hdr10`, `hlg`. */
  hdr: string | null
  bitDepth: number | null
}

/** An indexed film or episode file any member can play from the drive. */
export interface PlayableFile {
  id: string
  fileName: string
  sizeBytes: number
  quality: MediaFileQuality
  tech: MediaFileTech
  seasonNumber: number | null
  episodeNumber: number | null
  links: { stream: string }
}

/** One storage holding a copy of a version. */
export interface MediaLocation {
  fileId: string
  storageId: string
  /** The storage's display name, such as "Google Drive". */
  storageName: string
  links: { stream: string }
}

/**
 * One version of a film or episode: files with the same content are one version, whatever
 * storages hold them. The system plays from the location most likely to answer (the first).
 */
export interface MediaVersion {
  /** The first location's file id; the web player and play addresses take it. */
  id: string
  fileName: string
  sizeBytes: number
  quality: MediaFileQuality
  tech: MediaFileTech
  seasonNumber: number | null
  episodeNumber: number | null
  /** Where copies are, the one to play first first. */
  locations: MediaLocation[]
  /** The first location's stream. */
  links: { stream: string }
}

/** A download in flight that will bring a title into the drive, whoever started it. */
export interface AvailabilityDownload {
  id: string
  status: DownloadTaskStatus
  stage: 'downloading' | 'uploading' | null
  downloadedBytes: number
  totalBytes: number | null
  /** Downloaded share from 0 to 1, or null while the size is unknown. */
  progress: number | null
  /** Whether the person asking may play it now, while it downloads. */
  playable: boolean
  /** Present when playable: the download's playable files. */
  links: { files: string } | null
}

/** The asker's own latest request for the item (or for one season of a series). */
export interface AvailabilityRequest {
  id: string
  status: RequestStatus
  seasonNumber: number | null
  rejectionReason: string | null
}

/** A film's or series' availability, as a poster or title page shows it. */
export interface TitleAvailability {
  mediaKey: string
  kind: 'movie' | 'tv'
  state: AvailabilityState
  /** A film's versions, best quality first. Empty for a series: ask per season. */
  versions: MediaVersion[]
  /** A series' seasons with indexed files, and how many distinct episodes each holds. Empty for a film. */
  seasons: Array<{ seasonNumber: number; episodeCount: number }>
  downloads: AvailabilityDownload[]
  /** The asker's latest request per item (per season for a series). */
  requests: AvailabilityRequest[]
}

/** Where an episode's in-flight download keeps it, and whether the asker can play it now. */
export interface EpisodeDownload {
  downloadId: string
  /** The episode's file in the torrent, once the torrent's file list is known. */
  fileIdx: number | null
  playable: boolean
  /** Present when playable and the file is known. */
  links: { stream: string } | null
}

export interface EpisodeAvailability {
  episodeNumber: number
  state: AvailabilityState
  /** The episode's versions, best quality first. */
  versions: MediaVersion[]
  download: EpisodeDownload | null
}

/** One season of a series, episode by episode. */
export interface SeasonAvailability {
  mediaKey: string
  seasonNumber: number
  state: AvailabilityState
  /** Episodes with indexed files or a known place in an in-flight download, by episode number. */
  episodes: EpisodeAvailability[]
  /** The state of every episode not listed in `episodes`. */
  otherEpisodes: AvailabilityState
  /** Indexed files of the season whose names name no episode. */
  unplacedFiles: PlayableFile[]
  /** In-flight downloads that hold this season. */
  downloads: AvailabilityDownload[]
  /** The asker's latest request for this season. */
  request: AvailabilityRequest | null
}

/** Which kind of media a storage scan expects to find in the scanned folder. */
export const STORAGE_SCAN_COLLECTION_TYPES = ['movies', 'tvshows'] as const
export type StorageScanCollectionType = (typeof STORAGE_SCAN_COLLECTION_TYPES)[number]

export const STORAGE_SCAN_STATUSES = ['queued', 'running', 'completed', 'failed'] as const
export type StorageScanStatus = (typeof STORAGE_SCAN_STATUSES)[number]

/** A scan of a storage folder that adds the videos found in it to the Jellyfin libraries. */
export interface StorageScan {
  id: string
  storageId: string
  /** The scanned folder, relative to the storage root; empty for the whole storage. */
  path: string
  collectionType: StorageScanCollectionType
  status: StorageScanStatus
  addedCount: number
  updatedCount: number
  failedCount: number
  /** Video files the scan could not identify as a TMDB title; they wait in the match workspace. */
  unidentifiedCount: number
  /** Why the scan failed, or the last file that could not be added. */
  lastError: string | null
  createdAt: string
  finishedAt: string | null
}

export const STORAGE_SCAN_FILE_STATUSES = ['unidentified', 'matched', 'skipped'] as const
/** Why a stored file is unidentified: TMDB had no match for its name, or adding it failed. */
export const STORAGE_SCAN_FILE_REASONS = ['no_match', 'failed'] as const
export type StorageScanFileReason = (typeof STORAGE_SCAN_FILE_REASONS)[number]
/** What an unidentified file was matched to by hand: a film, or an episode of a series. */
export const STORAGE_SCAN_MATCH_KINDS = ['movie', 'tv'] as const
/** Unidentified files wait for a match; matched ones joined the library; skipped ones are not offered again. */
export type StorageScanFileStatus = (typeof STORAGE_SCAN_FILE_STATUSES)[number]

/** What the scan read from a file's path: the title it searched TMDB for. */
export interface StorageScanFileGuess {
  title: string
  year: number | null
  seasonNumber: number | null
  episodeNumber: number | null
}

/** The TMDB title a file was matched to. */
export type StorageScanFileMatch =
  | { kind: 'movie'; tmdbId: number }
  | { kind: 'tv'; tmdbId: number; seasonNumber: number; episodeNumber: number }

/** What a storage reports about a video file: Google Drive its picture size and length, OneDrive also its codecs. */
export interface StorageScanFileMedia {
  width: number | null
  height: number | null
  durationSeconds: number | null
  /** The video codec as the storage names it, such as a FourCC (`H264`). */
  videoCodec: string | null
  /** The audio format as the storage names it, such as `AAC`. */
  audioCodec: string | null
  audioChannels: number | null
}

/** A video file a storage scan could not identify (G19). */
export interface StorageScanFile {
  id: string
  scanId: string
  storageId: string
  /** The file's path from the storage root. */
  path: string
  name: string
  sizeBytes: number
  collectionType: StorageScanCollectionType
  status: StorageScanFileStatus
  /** Why it is unidentified: TMDB had no match for its name, or adding it failed. */
  reason: StorageScanFileReason
  error: string | null
  guess: StorageScanFileGuess
  /** A TMDB search for the guessed title found a likely match when the scan recorded the file. */
  guessed: boolean
  /** What the storage reports about the video; null when it reports nothing (S3, ZPan). */
  media: StorageScanFileMedia | null
  match: StorageScanFileMatch | null
  /** When the latest scan found it. */
  scannedAt: string
}

export const STORAGE_SCAN_CANDIDATE_REASONS = ['title_and_year', 'title', 'year', 'search'] as const
/** Why a candidate is offered: its title and year match the file name, only one of them, or TMDB returned it. */
export type StorageScanCandidateReason = (typeof STORAGE_SCAN_CANDIDATE_REASONS)[number]

/** A TMDB title the system guesses an unidentified file is, best first. */
export interface StorageScanFileCandidate {
  media: MediaSearchItem
  reason: StorageScanCandidateReason
  /** The single most likely candidate, chosen in the workspace by default. */
  best: boolean
}

/** How much of a storage each kind of content takes, and the drive's quota when it reports one. */
export interface StorageUsage {
  storageId: string
  /** Null when the storage does not report a quota (S3) or could not be reached. */
  totalBytes: number | null
  usedBytes: number | null
  byKind: { movie: number; series: number; unidentified: number }
}

/** The instance's capacity and library totals, for Admin › Overview and Storages. */
export interface StorageUsageReport {
  storages: StorageUsage[]
  library: { movies: number; series: number; episodes: number }
}

/** The signed-in user's Stremio addon links; both carry the user's addon token. */
export interface StremioAddonInstall {
  /** The addon's manifest URL, to paste into Stremio. */
  manifestUrl: string
  /** The same manifest as a stremio:// link, which opens Stremio to install it. */
  installUrl: string
}

/** The kinds the drive's film library filters by; anime is animation, film or series. */
export const LIBRARY_TITLE_KINDS = ['all', 'movie', 'tv', 'anime'] as const
export type LibraryTitleKind = (typeof LIBRARY_TITLE_KINDS)[number]

/** How the drive's film library is ordered: newest addition, rating, or title. */
export const LIBRARY_TITLE_SORTS = ['added', 'rating', 'title'] as const
export type LibraryTitleSort = (typeof LIBRARY_TITLE_SORTS)[number]

/** A film or series the drive holds, with what the built-in catalog knows about it. */
export interface LibraryTitle {
  mediaKey: string
  kind: MediaKind
  id: number
  /** When its newest file entered the library. */
  addedAt: string
  /** Animation by its genres. */
  anime: boolean
  /**
   * The catalog's details; null until the built-in catalog has ingested the title (it
   * catches up in the background), in which case the web reads TMDB for it.
   */
  media: MediaSearchItem | null
}

/** Every film and series in the drive that matches the filters, in the order asked. */
export interface LibraryTitles {
  items: LibraryTitle[]
  /** The genres of the titles of the chosen kind, for the genre filter. */
  genres: string[]
}

/** A title in the drive's newest additions, for Home's Recently added row. */
export interface RecentLibraryTitle extends LibraryTitle {
  /**
   * The episodes a series gained in its latest batch ("Season 2 · 3 new episodes"); null for a
   * film, or for a series that arrived whole.
   */
  newEpisodes: { seasonNumber: number; episodeCount: number } | null
}

export interface RecentLibraryTitles {
  items: RecentLibraryTitle[]
}

/** A film or episode the member stopped partway through, for Home's Continue watching. */
export interface ContinueWatchingItem {
  kind: 'movie' | 'episode'
  /** The film's TMDB id, or the series' for an episode. */
  tmdbId: number
  seasonNumber: number | null
  episodeNumber: number | null
  /** The film's or the series' title. */
  title: string
  episodeTitle: string | null
  logoUrl?: string | null
  /** The film's or the series' backdrop. */
  backdropUrl: string | null
  /** The episode's own still, when the catalogue has one. */
  stillUrl: string | null
  positionSeconds: number
  durationSeconds: number | null
  lastPlayedAt: string
}

/** Most recently played first; a series appears once, at its latest episode. */
export interface ContinueWatching {
  items: ContinueWatchingItem[]
}

/** A short-lived address of a version that an external player can open without signing in. */
export interface PlayAddress {
  url: string
  expiresAt: string
}

/** Where Play sends a title: the web player, or an external player by its URL scheme. */
export const PLAYER_KINDS = ['web', 'iina', 'vlc', 'infuse'] as const
export type PlayerKind = (typeof PLAYER_KINDS)[number]

/** A person's web playing preferences, kept per user. */
export interface PlayerPreferences {
  /** What Play does on a title page; a version the browser cannot play falls back to an external player. */
  defaultPlayer: PlayerKind
}

/** A stretch of a title, in seconds. */
export interface PlaybackSegment {
  start: number
  end: number
}

/**
 * A person's place in a film or episode, read from the built-in Jellyfin server's play state, so
 * it is the same one Jellyfin clients see.
 */
export interface PlaybackState {
  /** Where to resume, in seconds; 0 when not started or finished. */
  positionSeconds: number
  /** The title's length from the catalogue, when it is known. */
  durationSeconds: number | null
  played: boolean
  /** Whether the title is in the media server's catalogue; progress is kept only for titles that are. */
  tracked: boolean
  /** The opening titles, when the media server has markers for them. */
  intro: PlaybackSegment | null
  /** The end credits, when the media server has markers for them. */
  credits: PlaybackSegment | null
}

/** A person's place in one catalogued episode, by its numbers in the series. */
export interface EpisodePlayback {
  seasonNumber: number
  episodeNumber: number
  /** Where to resume, in seconds; 0 when not started or finished. */
  positionSeconds: number
  /** The episode's length from the catalogue, when it is known. */
  durationSeconds: number | null
  played: boolean
}

/**
 * A person's play state across a series (shared with Jellyfin clients): every catalogued episode
 * they have a place in or finished, and the one the series goes on with.
 */
export interface SeriesPlayback {
  /** Episodes started or watched; the others have no play state. */
  episodes: EpisodePlayback[]
  /**
   * The episode to go on with: the last one played when it is unfinished, else the first unwatched
   * catalogued episode after it. Null before anything was played, or when nothing is left.
   */
  upNext: { seasonNumber: number; episodeNumber: number } | null
}

/** What the web player reports as it plays. */
export interface PlaybackReport {
  positionSeconds: number
  /** What the player measured, used when the catalogue does not know the length. */
  durationSeconds: number | null
  /** The player closed or reached the end. */
  stopped: boolean
}

/** A subtitle file stored next to a video. */
export interface ExternalSubtitle {
  id: string
  /** ISO 639 code as the file name gave it, or "und". */
  language: string
  label: string
  /** The stored format, such as srt, ass or vtt. */
  format: string
  isDefault: boolean
  isForced: boolean
  /** The subtitle as WebVTT, for the browser's text tracks. */
  links: { vtt: string }
}

/** A public TMDB still shown behind the sign-in screen. */
export interface SignInBackdrop {
  title: string
  backdropUrl: string
  logoUrl: string | null
}

/** The kinds a request can be for, in the order they are shown. */
export const REQUEST_KINDS: readonly RequestKind[] = ['movie', 'tv', 'music', 'book']

/** How many requests of each kind a member may make in seven days; null means no limit. */
export type WeeklyQuotas = Record<RequestKind, number | null>

export const NO_WEEKLY_QUOTAS: WeeklyQuotas = { movie: null, tv: null, music: null, book: null }

/** The largest weekly quota an administrator can set for one kind. */
export const MAX_WEEKLY_QUOTA = 100

/** What a member is watching now: the last film or episode they left part way through. */
export interface MemberWatching {
  kind: 'movie' | 'episode'
  tmdbId: number
  title: string
  seasonNumber: number | null
  episodeNumber: number | null
  imageUrl: string | null
}

/** A device a member signed in from: a browser session or a Jellyfin client. */
export type MemberDevice =
  | { kind: 'browser'; userAgent: string | null; lastSeenAt: string }
  | { kind: 'app'; client: string; device: string; lastSeenAt: string }

/** A row of Admin › Users. */
export interface MemberSummary {
  id: string
  name: string
  email: string
  role: 'admin' | 'user'
  /** Added by the administrator and not signed in with their own password yet. */
  mustChangePassword: boolean
  /** Their requests are approved without an administrator (administrators always are). */
  autoApprove: boolean
  weeklyQuotas: WeeklyQuotas
  lastActiveAt: string | null
  watching: MemberWatching | null
  /** Requests made since the start of this month (UTC). */
  monthRequests: number
}

/** The detail panel of Admin › Users. */
export interface MemberDetail extends MemberSummary {
  /** Films and episodes played since the start of this month (UTC). */
  monthWatched: number
  recentRequests: Array<{ id: string; mediaKey: string; title: string; imageUrl: string | null }>
  devices: MemberDevice[]
}

/** The problem details of a request refused because the member's weekly quota is used up. */
/** The extension members of a 409 request-already-open problem. */
export interface RequestAlreadyOpenProblem {
  /** The work's open request, which the client shows where it stands; null when it closed meanwhile. */
  openRequestId: string | null
}

export interface RequestQuotaProblem {
  kind: RequestKind
  limit: number
  /** When a request frees up as the oldest counted one leaves the seven-day window; null for a quota of 0. */
  retryAt: string | null
}

/** What a member's own request policy allows them: whether requests start at once, and their weekly quotas. */
export interface OwnRequestPolicy {
  autoApprove: boolean
  /** Each kind the member has a weekly quota for (none for an administrator). */
  weeklyQuotas: Partial<Record<RequestKind, OwnWeeklyQuota>>
}

export interface OwnWeeklyQuota {
  limit: number
  /** Requests of this kind still possible in the current seven days. */
  remaining: number
  /** When the next request frees up while none remain; null otherwise or for a quota of 0. */
  retryAt: string | null
}

/**
 * Where a collection comes from: a TMDB film series (Dune), a smart collection the system keeps
 * (Top rated, Recently added), or one someone made in a Jellyfin client.
 */
export type CollectionSource = 'tmdb' | 'smart' | 'manual'

/** A collection (a Jellyfin BoxSet) as the Collections view lists it. */
export interface CollectionSummary {
  id: string
  name: string
  source: CollectionSource
  /** The TMDB collection of a TMDB film series; null for the others. */
  tmdbCollectionId: number | null
  /** How many of its titles the drive holds. */
  itemCount: number
  posterUrl: string | null
  /** The posters of its first four titles, for a smart collection's mosaic. */
  posters: string[]
}

export interface Collections {
  items: CollectionSummary[]
}

/**
 * A part of a collection: in the library, missing (it can be got), or not released yet (it is
 * got automatically once it is).
 */
export type CollectionPartState = 'library' | 'missing' | 'unreleased'

export interface CollectionPart {
  media: MediaSearchItem
  /** The release date (YYYY-MM-DD) when it is known. */
  releaseDate: string | null
  state: CollectionPartState
}

/** A collection page: every part in order with what the library holds of it. */
export interface CollectionDetails {
  /** The Jellyfin BoxSet's id; null for a TMDB series the library holds fewer than two parts of. */
  id: string | null
  name: string
  source: CollectionSource
  tmdbCollectionId: number | null
  overview: string | null
  posterUrl: string | null
  backdropUrl: string | null
  parts: CollectionPart[]
}

/** What an entry of a playlist is. Other kinds come from Jellyfin clients and are listed by title only. */
export type PlaylistEntryKind = 'movie' | 'episode' | 'other'

/** One entry of a playlist, in the playlist's order. */
export interface PlaylistEntry {
  /** The entry's own id (a Jellyfin PlaylistItemId): one title can appear twice. */
  entryId: string
  kind: PlaylistEntryKind
  /** The film's TMDB id, or its series' for an episode; null when unknown. */
  tmdbId: number | null
  seasonNumber: number | null
  episodeNumber: number | null
  /** The film's or series' title. */
  title: string
  /** The episode's own title. */
  episodeTitle: string | null
  releaseYear: string | null
  overview: string | null
  rating: number | null
  posterUrl: string | null
  backdropUrl: string | null
  runtimeSeconds: number | null
}

/** A personal playlist (a Jellyfin playlist), shared with every Jellyfin client. */
export interface PlaylistSummary {
  id: string
  name: string
  /** Films, episodes and other video entries. */
  videoCount: number
  /** Music entries. */
  audioCount: number
  /** Backdrops of its first four entries, for the cover mosaic. */
  covers: string[]
  createdAt: string
  updatedAt: string
}

export interface Playlists {
  items: PlaylistSummary[]
}

export interface PlaylistDetails extends PlaylistSummary {
  entries: PlaylistEntry[]
  /** The entries' running time together; null when none is known. */
  runtimeSeconds: number | null
}

/** A title to add to a playlist: a film, every episode of a series in order, or one episode. */
export type PlaylistTitle =
  | { kind: 'movie'; tmdbId: number }
  | { kind: 'tv'; tmdbId: number }
  | { kind: 'episode'; tmdbId: number; seasonNumber: number; episodeNumber: number }

/** A download as Admin › Downloads › Tasks lists it: any user's, with who asked for it. */
export interface AdminDownloadTask {
  id: string
  status: DownloadTaskStatus
  stage: 'downloading' | 'uploading' | null
  /** The release name. */
  name: string
  resourceKind: 'release' | 'music_track'
  resourceKey: string
  downloaderId: string
  downloaderName: string
  /** Who asked for it: the request's requester, or else the user who started it. */
  requester: { id: string; name: string }
  /** The request it fulfils, with what was requested and where its release came from. */
  request: {
    id: string
    title: string
    year: string | null
    imageUrl: string | null
    seasonNumber: number | null
    /** The indexer the release was found on, by name. */
    indexer: string | null
    /** The release's grade, such as `1080p WEB-DL`. */
    grade: string | null
  } | null
  /**
   * The film or series it downloads, for its poster and name: what its request asked for, or
   * else the title it was started for (a Stremio stream, say). Null for a download of no title.
   */
  media: { title: string; year: string | null; imageUrl: string | null; seasonNumber: number | null } | null
  infoHash: string | null
  totalBytes: number | null
  downloadedBytes: number
  storageUploadedBytes: number
  downloadBps: number
  storageUploadBps: number
  /** Whether a pause can stop it now: it runs on its node. A paused one is resumed instead. */
  pausable: boolean
  error: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

/**
 * How Admin › Downloads › Tasks groups a download's status: running on a node, waiting to
 * start, done, or stopped without finishing (download-task-groups.ts).
 */
export type DownloadTaskGroup = 'active' | 'queued' | 'completed' | 'failed'

export interface AdminDownloadTaskPage {
  items: AdminDownloadTask[]
  total: number
  page: number
  pageSize: number
  /** How many downloads each group holds under the same node and requester filters. */
  counts: Record<'all' | DownloadTaskGroup, number>
}

/** One task with what its node reported of the torrent and where it is stored. */
export interface AdminDownloadTaskDetails extends AdminDownloadTask {
  storage: { id: string; name: string } | null
  /** The folder on the storage it is written to, once Airkino chose it. */
  destination: string | null
  /** The torrent's pieces, while its node reports them. */
  pieces: { count: number; length: number } | null
  /** Its files: the torrent's while it runs, the stored ones once archived. */
  files: Array<{ path: string; sizeBytes: number }>
  /** The title the web player streams while it downloads; null when it cannot stream or matches none. */
  watch: AdminDownloadTaskWatch | null
}

/** A web player page: a film, or one episode of a series. */
export type AdminDownloadTaskWatch =
  | { kind: 'movie'; tmdbId: number }
  | { kind: 'episode'; tmdbId: number; seasonNumber: number; episodeNumber: number }
// ─── Subtitles (Admin › Metadata › Subtitles, IA D10 / G23) ─────────────────

/** The subtitle languages Airkino looks for. */
export const SUBTITLE_LANGUAGES = ['zh-Hans', 'zh-Hant', 'en'] as const
/** Where a fetched subtitle came from: a subtitle site, or a machine translation. */
export const SUBTITLE_ORIGINS = ['assrt', 'opensubtitles', 'machine'] as const
/** The subtitle formats Airkino keeps. */
export const SUBTITLE_FORMATS = ['srt', 'vtt', 'ass', 'ssa'] as const
export type SubtitleFormat = (typeof SUBTITLE_FORMATS)[number]
/** Whether a video's Chinese subtitle was found, and where. */
export const SUBTITLE_SEARCH_STATUSES = ['found', 'missing'] as const
export const SUBTITLE_FOUND_IN = ['fetched', 'stored', 'embedded'] as const
export type SubtitleLanguage = (typeof SUBTITLE_LANGUAGES)[number]

export const SUBTITLE_RETRY_INTERVALS = ['daily', 'weekly'] as const
export type SubtitleRetryInterval = (typeof SUBTITLE_RETRY_INTERVALS)[number]

/** How many days a title without a Chinese subtitle keeps being looked for; 0 is for good. */
export const SUBTITLE_RETRY_DAYS = [7, 30, 90, 0] as const
export type SubtitleRetryDays = (typeof SUBTITLE_RETRY_DAYS)[number]

export interface SubtitlePreferences {
  /** The language every film and episode should have. */
  primaryLanguage: 'zh-Hans' | 'zh-Hant'
  /** Taken when the primary language cannot be found; null takes nothing else. */
  fallbackLanguage: 'zh-Hans' | 'zh-Hant' | null
  /** Fetched as well, alongside the Chinese one; also the source of machine translation. */
  extraLanguage: 'en' | null
  /** A Chinese–English bilingual subtitle comes before a Chinese-only one. */
  preferBilingual: boolean
  /** A Chinese subtitle muxed into the video (read from its release name) counts as found. */
  embeddedCounts: boolean
  retryInterval: SubtitleRetryInterval
  retryDays: SubtitleRetryDays
  /** A found subtitle's timings are fitted to the library's version. */
  autoSync: boolean
  /** An English subtitle is machine translated when no Chinese one can be found. */
  translation: {
    enabled: boolean
    /** An OpenAI-compatible API, such as https://api.openai.com/v1. */
    baseUrl: string | null
    model: string
    /** The last four characters of the stored key, or null. */
    keyHint: string | null
  }
}

export interface SubtitlePreferencesPatch {
  primaryLanguage?: SubtitlePreferences['primaryLanguage']
  fallbackLanguage?: SubtitlePreferences['fallbackLanguage']
  extraLanguage?: SubtitlePreferences['extraLanguage']
  preferBilingual?: boolean
  embeddedCounts?: boolean
  retryInterval?: SubtitleRetryInterval
  retryDays?: SubtitleRetryDays
  autoSync?: boolean
  translation?: { enabled?: boolean; baseUrl?: string | null; model?: string; apiKey?: string }
}

export const SUBTITLE_SOURCE_IDS = ['assrt', 'opensubtitles'] as const
export type SubtitleSourceId = (typeof SUBTITLE_SOURCE_IDS)[number]

export interface SubtitleSource {
  id: SubtitleSourceId
  enabled: boolean
  /** Whether the credentials it needs are stored. */
  configured: boolean
  /** OpenSubtitles: the account the downloads count against. */
  username: string | null
  /** ok: last call answered; quota: out of downloads until resetAt; error: the last call failed. */
  status: 'ok' | 'quota' | 'error' | null
  message: string | null
  resetAt: string | null
  /** Subtitles this source supplied in the last seven days. */
  foundThisWeek: number
}

export interface SubtitleSourcePatch {
  enabled?: boolean
  /** assrt.net: the API token. OpenSubtitles: the API key. */
  apiKey?: string
  username?: string
  password?: string
}

/** A film or episode still without a Chinese subtitle. */
export interface SubtitleMissingItem {
  mediaFileId: string
  mediaType: MediaFileMediaType
  tmdbId: number
  title: string | null
  seasonNumber: number | null
  episodeNumber: number | null
  posterUrl: string | null
  /** Has a machine-translated subtitle while a human one is still looked for. */
  machineTranslated: boolean
  /** When it is looked for next; null once Airkino stopped looking. */
  nextSearchAt: string | null
}

export interface SubtitleCoverage {
  /** Films and episodes in the library. */
  total: number
  /** Of them, with a Chinese subtitle (fetched, stored beside the video, or embedded). */
  withChinese: number
  /** Subtitle files beside the videos: fetched, or stored with the release. */
  external: number
  /** Videos whose release name says a Chinese subtitle is muxed in. */
  embedded: number
  /** Films and episodes still without a Chinese subtitle. */
  missing: number
  /** The first missing ones, newest first. */
  missingSample: SubtitleMissingItem[]
}

// ─── Notifications ──────────────────────────────────────────────────────────

/** Where a notification can be sent (admin-notify.html). */
export const NOTIFICATION_CHANNEL_KINDS = ['telegram', 'bark', 'wecom', 'email', 'ntfy', 'discord', 'webhook'] as const
export type NotificationChannelKind = (typeof NOTIFICATION_CHANNEL_KINDS)[number]

/** What can be notified, in the order of the admin matrix. */
export const NOTIFICATION_EVENTS = [
  'request-pending',
  'request-completed',
  'request-rejected',
  'new-episode',
  'new-book',
  'new-works',
  'fulfilment-failed',
  'download-failed',
  'health',
  'scan-unidentified',
] as const
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number]

/**
 * The events that can go to the member they concern, on the channel they bound: the one who made
 * the request, or the member following the author, artist or series.
 */
export const MEMBER_NOTIFICATION_EVENTS = [
  'request-completed',
  'request-rejected',
  'new-episode',
  'new-book',
  'new-works',
  'download-failed',
] as const satisfies readonly NotificationEvent[]
export type MemberNotificationEvent = (typeof MEMBER_NOTIFICATION_EVENTS)[number]

/** The matrix column that stands for "the requester's own channel". */
export const NOTIFICATION_REQUESTER_TARGET = 'requester'

/** The language a channel's messages are written in. */
export const NOTIFICATION_LANGUAGES = ['zh', 'en'] as const
/** Where a notification on its way to a channel stands. */
export const NOTIFICATION_DELIVERY_STATUSES = ['pending', 'sending', 'sent', 'failed'] as const
export type NotificationLanguage = (typeof NOTIFICATION_LANGUAGES)[number]

/**
 * A channel's settings, by kind: Telegram (botToken, chatId), Bark (serverUrl, deviceKey),
 * WeCom and Discord (url), email (email), ntfy (serverUrl, topic, token) and webhook (url, secret).
 */
export interface NotificationChannelConfig {
  botToken?: string
  chatId?: string
  serverUrl?: string
  deviceKey?: string
  url?: string
  email?: string
  topic?: string
  token?: string
  /** Webhook only: the key its signatures are made with; Airkino generates it. */
  secret?: string
}

/**
 * The settings of each kind that are credentials. They are stored encrypted, come back from the
 * API masked (`••••` and their last four characters), and an empty value on an update keeps them.
 */
export const NOTIFICATION_SECRET_FIELDS = {
  telegram: ['botToken'],
  bark: ['deviceKey'],
  wecom: ['url'],
  email: [],
  ntfy: ['token'],
  discord: ['url'],
  webhook: ['secret'],
} as const satisfies Record<NotificationChannelKind, readonly (keyof NotificationChannelConfig)[]>

/** How a stored credential is shown: this prefix and its last four characters. */
export const NOTIFICATION_SECRET_MASK = '••••'

export function isNotificationSecretField(kind: NotificationChannelKind, field: keyof NotificationChannelConfig) {
  return (NOTIFICATION_SECRET_FIELDS[kind] as readonly string[]).includes(field)
}

export interface NotificationChannel {
  id: string
  kind: NotificationChannelKind
  label: string
  /** The kind's settings; its credentials (NOTIFICATION_SECRET_FIELDS) are masked. */
  config: NotificationChannelConfig
  language: NotificationLanguage
  /** How many notifications it delivered since midnight (UTC). */
  sentToday: number
  lastSentAt: string | null
  /** The last delivery's failure, until one succeeds again. */
  lastError: string | null
  createdAt: string
}

export interface NotificationChannelInput {
  kind: NotificationChannelKind
  label: string
  config: NotificationChannelConfig
  language: NotificationLanguage
}

/** The event × channel matrix: for each event, the channel ids (and "requester") it goes to. */
export interface NotificationRoutes {
  routes: Array<{ event: NotificationEvent; targets: string[] }>
}

/** A member's own channel and the events they want on it (settings.html#notify). */
export interface MemberNotificationSettings {
  channel: NotificationChannel | null
  events: MemberNotificationEvent[]
}

export interface MemberNotificationInput {
  kind: NotificationChannelKind
  config: NotificationChannelConfig
  language: NotificationLanguage
  events: MemberNotificationEvent[]
}

/** A webhook channel's signing secret, shown on request so a receiver can be set up. */
export interface NotificationWebhookSecret {
  secret: string
}

/** The outcome of "send a test". */
export interface NotificationTestResult {
  ok: boolean
  error: string | null
}

/** Trakt's device sign-in: the member enters `userCode` at `verificationUrl`, and the page checks back. */
export interface TraktDeviceLogin {
  id: string
  status: 'pending' | 'connected' | 'expired' | 'denied'
  userCode: string
  verificationUrl: string
  /** Seconds to wait between checks. */
  interval: number
  expiresAt: string
  connector: ConnectorSummary | null
}

/** Public list sites a list link can come from (settings.html › Imports › List links). */
export const IMPORT_LIST_PROVIDERS = ['letterboxd', 'tmdb', 'mdblist'] as const
export type ImportListProvider = (typeof IMPORT_LIST_PROVIDERS)[number]

export const IMPORT_LIST_FREQUENCIES = ['daily', 'weekly'] as const
export type ImportListFrequency = (typeof IMPORT_LIST_FREQUENCIES)[number]

/** What one list sync did. */
export interface ImportListSyncResult {
  /** Titles on the list. */
  scanned: number
  /** Titles new to Airkino's copy of the list, saved to the member's library. */
  added: number
  requested: number
  /** Titles no film or series could be found for. */
  unmatched: number
  /** Films AirMeta is still matching; the list is synced again within the hour. */
  pending: number
}

/** A public list a member follows; its titles are saved, and new ones handled by `policy`. */
export interface ImportListSummary {
  id: string
  provider: ImportListProvider
  url: string
  title: string
  frequency: ImportListFrequency
  policy: ImportPolicy
  /** Titles on the list at the last sync. */
  itemCount: number
  /** Of those, how many the library holds. */
  inLibraryCount: number
  lastSyncedAt: string | null
  lastError: string | null
  lastResult: ImportListSyncResult | null
  createdAt: string
  updatedAt: string
}

export interface ImportListInput {
  url: string
  frequency: ImportListFrequency
  policy: ImportPolicy
}

/** What a download's progress report changes; the rest of the download stays as it was. */
export interface LiveDownloadProgress {
  stage: 'downloading' | 'uploading' | null
  downloadedBytes: number
  storageUploadedBytes: number
  totalBytes: number | null
  downloadBps: number
  storageUploadBps: number
}

/**
 * What the server pushes to signed-in browsers over `GET /api/live`. A progress event carries
 * the new numbers, which the page applies in place; every other event only says what changed,
 * and the page reads it again through the API.
 */
export type LiveEvent =
  | ({ type: 'download.progress'; id: string } & LiveDownloadProgress)
  | { type: 'download.changed'; id: string }
  | { type: 'request.changed' }
  | { type: 'storage-scan.changed'; id: string }
  | { type: 'downloader.changed'; id: string }

export interface MusicPageState {
  request: RequestSummary | null
  /** An artist page: the member's follow of the artist (ADR 0022). */
  follow: Subscription | null
  /** An album's or a song's held tracks; on an artist page, the held tracks of the artist's albums. */
  tracks: LibraryTrack[]
  heldAlbum: LibraryAlbum | null
  artistAlbums: LibraryAlbum[]
  /** The albums the member saved: on an artist page all of them, on an album page this one. */
  savedAlbumKeys: string[]
  favoriteKeys: string[]
  /** An artist page: the library's open album requests, to mark the artist's albums being got. */
  albumRequests: RequestSummary[]
}
