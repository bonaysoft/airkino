import type { LibraryKind, MediaKind } from './common'
import type {
  BookAuthorRef,
  MediaSearchItem,
  MediaSourceConnection,
  MetadataLanguage,
  SubtitleSourceId,
} from './metadata'
import type { StorageScanFileMedia } from './storage'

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

/** A member's own display language for titles; null takes the instance's default. */
export interface MemberMetadataPreferences {
  language: MetadataLanguage | null
}

/** TMDB's statuses for a series that still airs or will: new episodes are still to come. */
export const AIRING_SERIES_STATUSES: readonly string[] = ['Returning Series', 'In Production', 'Planned', 'Pilot']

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
