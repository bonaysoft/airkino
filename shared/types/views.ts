import type { AvailabilityState, DownloadTaskStatus } from './acquisition'
import type { LibraryAlbum, LibraryBook, LibraryTrack, MediaFileQuality } from './library'
import type {
  BookSearchItem,
  MediaCollection,
  MediaExternalRating,
  MediaSearchItem,
  MusicAlbumSearchItem,
  MusicAlias,
  MusicArtistCredit,
  MusicArtistDetails,
  MusicCoverArt,
  MusicDiscoveryRange,
  MusicIdSource,
  MusicIdType,
  MusicMedium,
  MusicReleaseType,
} from './metadata'
import type { RequestStatus, RequestSummary, WeeklyQuotas } from './requests'
import type { MusicCollectionSummary, MusicLibraryTrack } from './shelf'
import type { MusicAutomaticRequests, Subscription } from './subscriptions'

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
export type MusicChartType = 'albums' | 'tracks'
export type MusicGenre = 'rock' | 'jazz' | 'electronic' | 'hip-hop' | 'classical' | 'pop' | 'metal'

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

export interface MusicCollectionDetails extends MusicCollectionSummary {
  tracks: MusicLibraryTrack[]
  automaticRequests: MusicAutomaticRequests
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

/** The longest range one calendar request may cover, in days. */
export const CALENDAR_MAX_RANGE_DAYS = 62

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

/** The signed-in user's Stremio addon links; both carry the user's addon token. */
export interface StremioAddonInstall {
  /** The addon's manifest URL, to paste into Stremio. */
  manifestUrl: string
  /** The same manifest as a stremio:// link, which opens Stremio to install it. */
  installUrl: string
}

/** A public TMDB still shown behind the sign-in screen. */
export interface SignInBackdrop {
  title: string
  backdropUrl: string
  logoUrl: string | null
}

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
