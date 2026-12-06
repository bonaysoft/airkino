import type { LibraryKind } from './common'
import type { LibraryBook } from './library'
import type { BookDetails, MediaSearchItem } from './metadata'
import type { MusicTrackRequest } from './requests'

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
