// What the library module needs from the outside, and the records it gives back. The library is
// airfin-core's catalog (ADR 0024): items for every work, and the files that make an item held.
import type { AlbumTrack } from '@server/domain/music-file'
import type { SubtitleCandidateInfo } from '@server/domain/subtitle-search'
import type { SourceTarget, SubtitleSourceCredentials } from '@server/modules/metadata'
import type {
  BookAnnotationColor,
  BookAuthorRef,
  BookFormat,
  CalendarMovieRelease,
  MediaFileMediaType,
  MediaFileQuality,
  PlaylistTitle,
  StorageScanCollectionType,
  StorageScanFileGuess,
  StorageScanFileMatch,
  StorageScanFileMedia,
  StorageScanFileStatus,
  SubtitleLanguage,
  SubtitleMissingItem,
  SubtitleSourceId,
} from '@shared/types'
import type { CatalogItemType, CatalogKey, ExternalId, MarkedWorkType } from './domain/item-keys'

/** The four libraries Jellyfin clients browse, by their Jellyfin collection type. */
export type LibraryCollection = 'movies' | 'tvshows' | 'music' | 'books'

/** What an item shows nothing filters on. Image paths are TMDB paths (`/abc.jpg`) or absolute URLs. */
export interface CardDetails {
  originalTitle?: string
  overview?: string
  genres?: string[]
  /** Who made it, by name: a track's artists, a book's authors. */
  creators?: string[]
  /** A book's authors with their ids at its source, for the author pages. */
  authorRefs?: BookAuthorRef[]
  posterPath?: string
  backdropPath?: string
  stillPath?: string
  /** A film's or a series' title art. */
  logoPath?: string
  /** The instant an episode airs, as TVmaze gives it. */
  airTime?: string
  /** A film's dated releases by kind (theatrical, digital, physical), read with its schedule. */
  releases?: Array<{ date: string; release: CalendarMovieRelease }>
  /** The episode is its season's last. */
  seasonFinale?: boolean
}

/** An item's card, as its source describes it (airfin-core's ItemCard). */
export interface CatalogCard {
  title: string
  sortTitle?: string
  year?: number
  /** `YYYY-MM-DD`. */
  premiereDate?: string
  status?: 'Continuing' | 'Ended' | 'Unreleased'
  communityRating?: number
  runtimeTicks?: number
  tmdbCollectionId?: number
  details?: CardDetails
}

/** One item on the way down to the item a file goes under. */
export interface CatalogNode {
  key: CatalogKey
  card?: CatalogCard
  /** A track's number and disc. */
  indexNumber?: number
  parentIndexNumber?: number
  /** Further ids of the same item, beside its key's. */
  externalIds?: ExternalId[]
  /**
   * The card was read from its source just now, so a new item counts as refreshed; without it a
   * new item's card (a page's preview, a placeholder) is read by the next refresher pass.
   */
  fresh?: boolean
}

/** What a file's streams are, as far as anything knows. A lossless track's bit depth rides here too. */
export interface FileMediaInfo {
  bitrate?: number
  audioCodec?: string
  videoCodec?: string
  sampleRate?: number
  channels?: number
  bitDepth?: number
  /** A video's resolution and source, as the release it came from gave them. */
  quality?: MediaFileQuality
}

/** Where a file goes in the library: which library, and the items from the top down to its own. */
export interface FilePlacement {
  collection: LibraryCollection
  /** The top item first; the last one holds the file. */
  items: CatalogNode[]
  /**
   * Items the library knows beside the file's own, under the same parent, kept virtual until a
   * file arrives for them: the other tracks of an album.
   */
  siblings?: CatalogNode[]
  mediaInfo?: FileMediaInfo
}

/** An object in a storage. */
export interface StoredObject {
  storageId: string
  /** The storage's own key for it, which playback opens it by. */
  key: string
  /** Its path in the storage. */
  path: string
  name: string
  sizeBytes: number
}

/** A file of the library. */
export interface LibraryFileRecord extends StoredObject {
  id: string
  itemId: string
  itemType: CatalogItemType
  container: string
  mediaInfo: FileMediaInfo | null
  createdAt: number
  updatedAt: number
}

/** Writes and the questions every kind shares. */
export interface LibraryCatalog {
  /** Files a stored object under its item, creating the items it names; the same object filed again moves. */
  file(placement: FilePlacement, object: StoredObject): Promise<LibraryFileRecord>
  /**
   * Records the items a placement names, the last one and its siblings kept virtual until a file
   * arrives for them: what a download will be filed under, or a work a member marked, known before
   * its files are. Returns the ids of the placement's items, from the top down.
   */
  describe(placement: Omit<FilePlacement, 'mediaInfo'>): Promise<string[]>
  /** A scanned subtitle file, which follows the video it sits beside. */
  fileSubtitle(object: StoredObject): Promise<void>
  /** Takes a file out of the library; its item and those above it stop being held once nothing under them is. */
  removeFile(fileId: string): Promise<LibraryFileRecord | null>
  getFile(fileId: string): Promise<LibraryFileRecord | null>
  /** Which of these paths in a storage were ever filed, removed files included. */
  filedPaths(storageId: string, paths: readonly string[]): Promise<Set<string>>
  /**
   * Whether the library holds each item: it has a file, or each of its children does. An item the
   * catalog does not know is not held.
   */
  holds(keys: readonly CatalogKey[]): Promise<boolean[]>
  /** Whether the catalog knows an item, held or not: a file for a known item needs no card read. */
  knows(key: CatalogKey): Promise<boolean>
  /** The item a key names, held or not; null when the catalog does not know it. */
  find(key: CatalogKey): Promise<string | null>
  /** Writes what a source now says about an item the catalog knows; false when it does not know it. */
  refreshCard(key: CatalogKey, card: Partial<CatalogCard>): Promise<boolean>
  /** How items are shown, by id; an id the catalog does not know is left out. */
  views(ids: readonly string[]): Promise<Map<string, CatalogItemView>>
  /**
   * The items each work's media key names: a film's, an album's or a song's item, a book's ebook
   * and audiobook, a series' seasons. A key the catalog knows no item of maps to none.
   */
  itemIdsOf(mediaKeys: readonly string[]): Promise<Map<string, string[]>>
  /** Whether the library holds each item, by id, by the rule of `holds`. */
  holdsItems(ids: readonly string[]): Promise<boolean[]>
  /** The items carrying these ids of one provider, by id; an id no item carries is left out. */
  itemsByExternalIds(provider: string, externalIds: readonly string[]): Promise<Map<string, string>>
  /** Gives an item second ids, such as another site's id for it; an id another item carries stays there. */
  addExternalIds(itemId: string, ids: readonly ExternalId[]): Promise<void>
}

/** An item as other modules show it. */
export interface CatalogItemView {
  id: string
  type: CatalogItemType
  /** The media key of its work; a season's is its series'. Null when no media key names it. */
  mediaKey: string | null
  /** A season's number. */
  seasonNumber: number | null
  /** A season's is its series' title. */
  title: string
  year: string | null
  /** Its poster or cover; a season without one shows its series'. */
  imageUrl: string | null
  creators: string[]
}

// ─── Films and series ───────────────────────────────────────────────────────

/** A film or episode file of the library, by its title's TMDB id. */
export interface MediaFileRecord {
  id: string
  itemId: string
  tmdbId: number
  imdbId: string | null
  mediaType: MediaFileMediaType
  /** Null for a series file the library could not place on a season. */
  seasonNumber: number | null
  /** Null for a series file the library could not place on an episode. */
  episodeNumber: number | null
  storageId: string
  /** The storage's key for the file (see StoredObject.key). */
  key: string
  /** Its path in the storage. */
  objectKey: string
  fileName: string
  sizeBytes: number
  /** Read from the file's name. */
  quality: MediaFileQuality
  createdAt: number
  updatedAt: number
}

/** Narrows the library's video files. A series lookup names the season and episode as well. */
export interface MediaFileQuery {
  tmdbId?: number
  /** Required with tmdbId, since films and series have separate TMDB ids. */
  mediaType?: MediaFileMediaType
  imdbId?: string
  seasonNumber?: number
  episodeNumber?: number
}

/** A film or series the library holds, with its card. */
export interface IndexedTitle {
  mediaType: MediaFileMediaType
  tmdbId: number
  /** When its newest file was filed (epoch ms). */
  addedAt: number
  catalog: {
    title: string
    originalTitle: string | null
    overview: string | null
    year: number | null
    rating: number | null
    genres: string[]
    /** A TMDB image path (`/abc.jpg`) or an absolute URL. */
    posterPath: string | null
    backdropPath: string | null
  } | null
}

/** The film and episode files of the library, on enabled storages. */
export interface MediaFilesRepo {
  list(query: MediaFileQuery & { page: number; pageSize: number }): Promise<{ items: MediaFileRecord[]; total: number }>
  get(id: string): Promise<MediaFileRecord | null>
  /** Every file of these titles, optionally of one season. */
  listByTitles(
    mediaType: MediaFileMediaType,
    tmdbIds: readonly number[],
    seasonNumber?: number,
  ): Promise<MediaFileRecord[]>
  /** How many distinct episodes each season of these series holds. */
  countSeriesEpisodes(
    tmdbIds: readonly number[],
  ): Promise<Array<{ tmdbId: number; seasonNumber: number; episodeCount: number }>>
  /** Every film and series with files on an enabled storage. */
  listTitles(): Promise<IndexedTitle[]>
}

// ─── Music ──────────────────────────────────────────────────────────────────

/** An album the library knows, with its listed tracks. */
export interface MusicLibraryAlbumRecord {
  itemId: string
  /** `musicbrainz:release-group:<mbid>`. */
  albumKey: string
  title: string
  artist: string | null
  /** `musicbrainz:artist:<mbid>`. */
  artistKey: string | null
  releaseYear: string | null
  coverUrl: string | null
  genres: string[]
  /** Every track its release lists, held or not. */
  tracks: AlbumTrack[]
}

/** A track file of the library, with its album. */
export interface MusicLibraryTrackRow {
  /** The file's id. */
  id: string
  discNumber: number
  trackNumber: number | null
  title: string
  recordingKey: string | null
  durationMs: number | null
  format: string
  bitDepth: number | null
  sampleRateHz: number | null
  storageId: string
  key: string
  objectKey: string
  fileName: string
  sizeBytes: number
  createdAt: number
  album: MusicLibraryAlbumRecord
}

/** Album items whose cover is due to be read again. */
export interface DueAlbumCover {
  itemId: string
  albumKey: string
}

export interface MusicLibraryRepo {
  findAlbum(albumKey: string): Promise<MusicLibraryAlbumRecord | null>
  getFile(id: string): Promise<MusicLibraryTrackRow | null>
  /** Every track file on an enabled storage, optionally of one album or recording, in album and track order. */
  listTracks(albumKey?: string, recordingKey?: string): Promise<MusicLibraryTrackRow[]>
  /** Held or saved albums with no cover read since `retryBefore`, or none read since `refreshBefore`. */
  listAlbumsDueForCover(due: { retryBefore: number; refreshBefore: number }, limit: number): Promise<DueAlbumCover[]>
  /** Records a read of an album's cover: the cover when one was found. */
  updateAlbumCover(itemId: string, coverUrl: string | null): Promise<void>
}

// ─── Books ──────────────────────────────────────────────────────────────────

/** A book the library knows. */
export interface BookLibraryBookRecord {
  /** The book's media key: `openlibrary:work:…`, `isbn:book:…` or `doubanbook:book:…`. */
  bookKey: string
  title: string
  authors: string[]
  authorRefs?: BookAuthorRef[]
  firstPublishYear: number | null
  coverUrl: string | null
  subjects: string[]
}

/** An ebook file or an audiobook part of the library, with its book. */
export interface BookLibraryFileRow {
  id: string
  itemId: string
  format: BookFormat
  /** `epub`, `pdf`, `m4b`, `mp3`… */
  fileFormat: string
  /** An audiobook part's position, read from its name; null for an ebook file. */
  partNumber: number | null
  title: string
  storageId: string
  key: string
  objectKey: string
  fileName: string
  sizeBytes: number
  createdAt: number
  book: BookLibraryBookRecord
}

export interface BookLibraryRepo {
  /** Every book file on an enabled storage, optionally of one book, newest book first. */
  listFiles(bookKey?: string): Promise<BookLibraryFileRow[]>
  getFile(id: string): Promise<BookLibraryFileRow | null>
}

// ─── Storage scans ──────────────────────────────────────────────────────────

/** Bytes each kind of content takes per storage, and how many works the library holds. */
export interface LibraryUsage {
  /** Unidentified files are the videos scans found and could not name. */
  storages: Array<{
    storageId: string
    movie: number
    series: number
    music: number
    book: number
    unidentified: number
  }>
  library: { movies: number; series: number; episodes: number }
}

/** What a scanned file's path says it is. */
export interface ScannedFiles {
  classify(path: string): 'video' | 'subtitle' | 'other'
  /** The title, year, season and episode a video's path gives; null for a file that is not a video. */
  read(collectionType: StorageScanCollectionType, path: string): StorageScanFileGuess | null
}

/** Rebuilds the system's collections from the library. */
export interface CollectionsRebuild {
  /**
   * TMDB film series and the smart collections, unless an administrator turned them off.
   * `onlyWhenChanged` skips the work when no item changed since the last rebuild. The source is
   * null when TMDB is not configured.
   */
  reconcile(source: SourceTarget | null, options: { onlyWhenChanged: boolean }): Promise<boolean>
}

/** A video item of the library whose card is older than asked. */
/** The library's video items, as the storage usage reads them. */
export interface LibraryVideoItems {
  usage(): Promise<LibraryUsage>
}

// ─── Member state, lists, subtitles and annotations over the catalog ─────────

export interface BookAnnotationRecord {
  id: string
  userId: string
  fileId: string
  location: string
  quote: string
  color: BookAnnotationColor
  note: string | null
  chapter: string | null
  createdAt: number
  updatedAt: number
}

/** Passages members marked in ebook files; a delete leaves a tombstone the reads skip. */
export interface BookAnnotationsRepo {
  /** The member's live annotations in one file, oldest first. */
  list(userId: string, fileId: string): Promise<BookAnnotationRecord[]>
  get(userId: string, id: string): Promise<BookAnnotationRecord | null>
  create(record: BookAnnotationRecord): Promise<void>
  update(record: BookAnnotationRecord): Promise<void>
  /** Returns false when the member has no live annotation by that id. */
  delete(userId: string, id: string, now: number): Promise<boolean>
}

/** A film, series or episode of the built-in catalog, as a collection or playlist lists it. */
export interface CatalogEntry {
  itemId: string
  type: string
  /** The film's or series' TMDB id; an episode carries its series'. */
  tmdbId: number | null
  /** The film's or series' title. */
  title: string
  episodeTitle: string | null
  seasonNumber: number | null
  episodeNumber: number | null
  year: number | null
  overview: string | null
  rating: number | null
  /** TMDB image paths or absolute URLs; an episode has its series' poster. */
  posterPath: string | null
  backdropPath: string | null
  runtimeTicks: number | null
}

export interface CollectionRecord {
  id: string
  name: string
  overview: string | null
  source: string
  tmdbCollectionId: number | null
  posterPath: string | null
  backdropPath: string | null
}

/** The collections (Jellyfin BoxSets) the built-in server keeps. */
export interface CollectionsRepo {
  /** Every collection, with how many titles it holds and its first four, by name. */
  list(): Promise<Array<CollectionRecord & { itemCount: number; firstEntries: CatalogEntry[] }>>
  get(id: string): Promise<(CollectionRecord & { entries: CatalogEntry[] }) | null>
  findByTmdbCollection(tmdbCollectionId: number): Promise<CollectionRecord | null>
}

export interface PlaylistRecord {
  id: string
  name: string
  ownerUserId: string | null
  createdAt: string
  updatedAt: string
}

export interface PlaylistEntryRecord {
  entryId: string
  item: CatalogEntry
}

/** Personal playlists of the built-in Jellyfin server, which every Jellyfin client shares. */
export interface PlaylistsRepo {
  /** The playlists a person sees: their own and those without an owner, with every entry in order. */
  listVisible(userId: string): Promise<Array<PlaylistRecord & { entries: PlaylistEntryRecord[] }>>
  get(id: string): Promise<(PlaylistRecord & { entries: PlaylistEntryRecord[] }) | null>
  create(input: { ownerUserId: string; name: string; itemIds: string[] }): Promise<PlaylistRecord>
  delete(id: string): Promise<void>
  /** Appends items at the end, in the order given. */
  append(id: string, itemIds: string[]): Promise<void>
  removeEntry(id: string, entryId: string): Promise<boolean>
  /** Stores the entries' order; entries not named keep their place after those named. */
  reorder(id: string, entryIds: string[]): Promise<void>
  /** The catalog items a title adds: the film, a series' episodes in order, or one episode. */
  findTitleItems(title: PlaylistTitle): Promise<string[]>
}

export interface StorageScanFileRecord {
  id: string
  scanId: string
  storageId: string
  objectKey: string
  path: string
  name: string
  sizeBytes: number
  collectionType: StorageScanCollectionType
  status: StorageScanFileStatus
  reason: 'no_match' | 'failed'
  error: string | null
  guess: StorageScanFileGuess
  /** A TMDB search for the guessed title found a likely match when the scan recorded the file. */
  guessed: boolean
  media: StorageScanFileMedia | null
  match: StorageScanFileMatch | null
  createdAt: number
  updatedAt: number
}

export interface UnidentifiedFilesRepo {
  /**
   * Records an unidentified file a scan found. A file already recorded keeps its id; an
   * unidentified one takes the new scan's details, a skipped or matched one is left alone.
   * Returns false when the file was skipped or matched before, so it is not counted again.
   */
  record(record: StorageScanFileRecord): Promise<boolean>
  get(id: string): Promise<StorageScanFileRecord | null>
  /** Files of one status on enabled storages, optionally of one storage, oldest found first. */
  list(input: { status: StorageScanFileStatus; storageId?: string; limit: number }): Promise<StorageScanFileRecord[]>
  /** Moves an unidentified file to matched or skipped; false when it is no longer unidentified. */
  resolve(
    id: string,
    patch: { status: 'matched' | 'skipped'; match: StorageScanFileMatch | null; updatedAt: number },
  ): Promise<boolean>
}

// ─── Play state (the built-in Jellyfin server's, shared with every Jellyfin client) ───

/** A film, or one episode of a series, by its TMDB ids. */
export type PlayTitle =
  | { kind: 'movie'; tmdbId: number }
  | { kind: 'episode'; tmdbId: number; seasonNumber: number; episodeNumber: number }

/** A catalogue item of the media server. */
export interface PlayCatalogItem {
  id: string
  /** The length the catalogue knows, in ticks. */
  runtimeTicks: number | null
}

export interface PlayStateRecord {
  itemId: string
  positionTicks: number
  isPlayed: boolean
  playCount: number
  lastPlayedAt: string | null
  updatedAt: string
}

/** A catalogued episode of a series, by its numbers. */
export interface PlayCatalogEpisode extends PlayCatalogItem {
  seasonNumber: number
  episodeNumber: number
}

/** A film or episode a person stopped in, with what the catalogue says about it. */
export interface InProgressRecord {
  kind: 'movie' | 'episode'
  /** The film's TMDB id, or the series' for an episode. */
  tmdbId: number
  seasonNumber: number | null
  episodeNumber: number | null
  /** The film's or the series' title. */
  title: string
  episodeTitle: string | null
  /** TMDB image paths (`/abc.jpg`) or absolute URLs. */
  backdropPath: string | null
  /** The film's or the series' portrait poster. */
  posterPath: string | null
  stillPath: string | null
  positionTicks: number
  isPlayed: boolean
  runtimeTicks: number | null
  lastPlayedAt: string
}

export interface PlayStateRepo {
  /** The catalogue item of a film or episode; null when the media server does not hold it. */
  findItem(title: PlayTitle): Promise<PlayCatalogItem | null>
  /** The items a watched mark of a film or series covers: the film, or the series and its episodes. */
  listTitleItemIds(kind: 'movie' | 'tv', tmdbId: number): Promise<string[]>
  /** The catalogued episodes of a series that have a season and an episode number. */
  listSeriesEpisodes(tmdbId: number): Promise<PlayCatalogEpisode[]>
  listStates(userId: string, itemIds: readonly string[]): Promise<PlayStateRecord[]>
  saveStates(userId: string, states: readonly PlayStateRecord[]): Promise<void>
  /**
   * Films and episodes with a saved place that are not marked played, most recently played
   * first; at most `limit` of them.
   */
  listInProgress(userId: string, limit: number): Promise<InProgressRecord[]>
}

export interface MediaSegment {
  type: 'intro' | 'credits' | 'recap' | 'other'
  startTicks: number
  endTicks: number
}

/** Opening and credits markers of a catalogue item, from the media server's plugins. */
export interface MediaSegmentsGateway {
  forItem(itemId: string): Promise<MediaSegment[]>
}

/** A subtitle file the media server found next to a video. */
export interface SubtitleRecord {
  id: string
  storageId: string
  /** Its key in the storage. */
  remoteId: string
  fileName: string
  language: string
  displayTitle: string
  codec: string
  isDefault: boolean
  isForced: boolean
}

export interface SubtitlesRepo {
  /** Subtitles stored next to a video file of the library. */
  listForFile(fileId: string): Promise<SubtitleRecord[]>
  get(id: string): Promise<SubtitleRecord | null>
}

export type FetchedSubtitleOrigin = SubtitleSourceId | 'machine'

export interface FetchedSubtitleRecord {
  id: string
  mediaFileId: string
  language: SubtitleLanguage
  bilingual: boolean
  origin: FetchedSubtitleOrigin
  sourceRef: string | null
  releaseName: string | null
  format: 'srt' | 'vtt' | 'ass' | 'ssa'
  content: string
  syncScale: number | null
  syncOffsetMs: number | null
  createdAt: number
}

export interface SubtitleSearchState {
  mediaFileId: string
  status: 'found' | 'missing'
  foundIn: 'fetched' | 'stored' | 'embedded' | null
  attempts: number
  firstSearchedAt: number
  lastSearchedAt: number
  nextSearchAt: number | null
}

/** An indexed video the subtitle search works on, with what the built-in catalog knows of it. */
export interface SubtitleSearchTarget {
  file: MediaFileRecord
  title: string | null
  originalTitle: string | null
  year: number | null
  runtimeMs: number | null
  state: SubtitleSearchState | null
}

export interface SubtitleCoverageCounts {
  total: number
  withChinese: number
  external: number
  embedded: number
}

export interface FetchedSubtitlesRepo {
  /** A video's fetched subtitles, without their text. */
  listForFile(mediaFileId: string): Promise<Array<Omit<FetchedSubtitleRecord, 'content'>>>
  get(id: string): Promise<FetchedSubtitleRecord | null>
  add(record: FetchedSubtitleRecord): Promise<void>
  /** Removes fetched subtitles and their entries in the built-in catalog. */
  remove(ids: readonly string[]): Promise<void>
  /** How many subtitles each origin supplied since then. */
  countSince(since: number): Promise<Partial<Record<FetchedSubtitleOrigin, number>>>
  /**
   * Lists fetched subtitles in the built-in Jellyfin catalog (as jf_media_subtitles rows under
   * FETCHED_SUBTITLE_STORAGE_ID) once their video is catalogued; returns how many it linked.
   */
  linkToCatalogue(label: (record: Omit<FetchedSubtitleRecord, 'content'>) => string, limit: number): Promise<number>
  /** Live indexed videos never searched yet (newest first), then those whose next search is due. */
  listDue(now: number, limit: number): Promise<SubtitleSearchTarget[]>
  saveSearch(state: SubtitleSearchState): Promise<void>
  coverage(): Promise<SubtitleCoverageCounts>
  /** Live videos without a Chinese subtitle, newest first. */
  listMissing(input: { page: number; pageSize: number }): Promise<{
    items: Array<
      Omit<SubtitleMissingItem, 'nextSearchAt' | 'posterUrl'> & {
        posterPath: string | null
        nextSearchAt: number | null
        searched: boolean
      }
    >
    total: number
  }>
  /** Makes every video still without a Chinese subtitle due now, including those no longer looked for. */
  requeueMissing(now: number): Promise<number>
}

// ─── A member's marks on works (jf_user_playback): saved is Favorite, watched is Played ─────

/** A work a member marked saved or watched, with its card. */
export interface MarkedWork {
  itemId: string
  type: MarkedWorkType
  /** The media key the work is addressed by. */
  mediaKey: string
  title: string
  year: number | null
  /** A TMDB image path (`/abc.jpg`) or an absolute URL. */
  posterPath: string | null
  /** A film's or a series' TMDB id. */
  tmdbId: number | null
  /** An album's artists, a book's authors. */
  creators: string[]
  /** The rest of its card. */
  details: CardDetails
  communityRating: number | null
  /** The library holds it. */
  held: boolean
  /** Epoch ms; null when it is not saved. */
  favoritedAt: number | null
  /** Epoch ms; null when it is not watched. */
  playedAt: number | null
  updatedAt: number
}

export interface MarkedWorksFilter {
  types: readonly MarkedWorkType[]
  /** `saved` and `unwatched` are the saved works not watched. */
  status: 'all' | 'saved' | 'unwatched' | 'watched'
  onlyHeld?: boolean
  orderBy?: 'savedAt desc' | 'savedAt asc' | 'watchedAt desc' | 'watchedAt asc'
}

/** A member's mark on one item. */
export interface ItemMark {
  favoritedAt: number | null
  playedAt: number | null
  updatedAt: number
}

/**
 * Where a member is in a book's ebook or audiobook: the file, the place in it (an EPUB CFI or
 * `page:<n>`; for an audiobook part, the second), how far through the whole book, and the chapter.
 */
export interface BookPlace {
  fileId: string
  location: string
  fraction: number
  chapter: string | null
}

export interface MemberStateRepo {
  /** The works a member marked, as every kind's Saved lists them: one query, one page. */
  listMarked(
    userId: string,
    filter: MarkedWorksFilter,
    page: { offset: number; limit: number } | null,
  ): Promise<{ rows: MarkedWork[]; total: number }>
  /** The member's marks on these items; an item with neither mark is left out. */
  marksOf(userId: string, itemIds: readonly string[]): Promise<Map<string, ItemMark>>
  /** Saves an item (`favoritedAt`) or unsaves it (null); its other state is kept. */
  setFavorite(userId: string, itemId: string, favoritedAt: number | null, now: number): Promise<void>
  /** Every film and series some member marked, for the calendar's warmer. */
  listMarkedTitles(): Promise<Array<{ kind: 'movie' | 'tv'; tmdbId: number }>>
  /** Where the member is in each of these books' items (a Book's ebook, an AudioBook). */
  placesOf(userId: string, itemIds: readonly string[]): Promise<Map<string, BookPlace & { updatedAt: number }>>
  /** Records a place in a book's item; the book counts as read once it is nearly finished. */
  savePlace(userId: string, itemId: string, place: BookPlace, finished: boolean, now: number): Promise<void>
}

// ─── Songs and the lists they are in ────────────────────────────────────────

/** An album a song of a music service is on, as the service describes it. */
export interface SongAlbum {
  /** The album's item. */
  id: string
  provider: string
  externalId: string
  title: string
  artists: string[]
  releaseDate: string | null
  coverUrl: string | null
  discNumber: number | null
  trackNumber: number | null
  /** When its details were last read from the service (epoch ms); null when never. */
  refreshedAt: number | null
}

/** A song, as a list holds it: a music service's song, or a MusicBrainz album track. */
export interface SongRecord {
  /** The song's item. */
  id: string
  /** `netease`, or `musicbrainz` for an album track. */
  provider: string
  externalId: string
  /** `netease:track:<id>`, or `musicbrainz:recording:<mbid>`. */
  mediaKey: string
  title: string
  artists: string[]
  album: SongAlbum | null
  coverUrl: string | null
  durationMs: number | null
  /** The library holds the song: its own item, or the album track it was matched to. */
  held: boolean
  musicbrainz: {
    status: 'matched' | 'not_found' | 'pending'
    recordingKey: string | null
    albumKey: string | null
  }
}

/** A song a music service lists, to record. */
export interface SongInput {
  provider: string
  externalId: string
  title: string
  artists: string[]
  coverUrl: string | null
  durationMs: number | null
  album: {
    externalId: string
    title: string
    artists: string[]
    releaseDate: string | null
    coverUrl: string | null
    discNumber: number | null
    trackNumber: number | null
    /** The details were read from the service now. */
    refreshed: boolean
  } | null
}

export interface SongMatch {
  recordingKey: string | null
  albumKey: string | null
  checkedAt: number
}

/** Music services' songs and their albums, as virtual items of the catalog, and what MusicBrainz says they are. */
export interface SongsRepo {
  /** Records songs a service lists, returning their items in order. */
  record(songs: readonly SongInput[]): Promise<string[]>
  /** The songs of these items, in the order given; an item that is no song is left out. */
  list(itemIds: readonly string[]): Promise<SongRecord[]>
  get(itemId: string): Promise<SongRecord | null>
  /** A service's song by its media key (`netease:track:<id>`). */
  findByMediaKey(mediaKey: string): Promise<SongRecord | null>
  /** A service's albums whose details were read after `since`. */
  listFreshAlbums(provider: string, externalIds: readonly string[], since: number): Promise<SongAlbum[]>
  /** Songs in members' lists that were never looked up, or not found and looked up before `staleBefore`. */
  listToMatch(staleBefore: number, limit: number): Promise<SongRecord[]>
  setMatch(itemId: string, match: SongMatch, now: number): Promise<void>
  /** Songs of a service in members' lists, by item id, a page after `after`. */
  listListed(provider: string, after: string | null, limit: number): Promise<SongRecord[]>
}

/** A list's entry. */
export interface ListEntry {
  entryId: string
  song: SongRecord
  /** Epoch ms. */
  addedAt: number
}

/** A member's list of songs (epoch ms). */
export interface SongList {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

/** Members' lists of songs: their liked songs, and the playlists they sync. */
export interface SongListsRepo {
  /** The member's liked songs list, made the first time it is asked for. */
  likedSongs(userId: string): Promise<SongList>
  /** A list the member owns, by id; null when it is not theirs. */
  get(userId: string, id: string): Promise<SongList | null>
  /** The member's lists, newest first, with how many songs each has. */
  list(userId: string): Promise<Array<SongList & { songCount: number }>>
  create(userId: string, name: string): Promise<{ id: string }>
  rename(id: string, name: string): Promise<void>
  delete(id: string): Promise<void>
  entries(listId: string): Promise<ListEntry[]>
  /** Adds an item at the end unless the list has it; one row. */
  add(listId: string, itemId: string): Promise<void>
  /** Takes an item out of the list; one row. */
  remove(listId: string, itemId: string): Promise<boolean>
  /** Sets a synced list's entries to the service's order. */
  replace(listId: string, itemIds: readonly string[]): Promise<void>
  /** Which of these items the list has. */
  has(listId: string, itemIds: readonly string[]): Promise<Set<string>>
}

// ─── Cards on items ─────────────────────────────────────────────────────────

/** A film's or a series' card, as its item keeps it. */
export interface TitleCardRecord {
  itemId: string
  kind: 'movie' | 'tv'
  tmdbId: number
  title: string
  year: number | null
  /** `YYYY-MM-DD`: a film's release, a series' first air date. */
  premiereDate: string | null
  communityRating: number | null
  details: CardDetails
  /** The library holds it. */
  held: boolean
}

/** An item whose card the refresher reads next. */
export interface DueItem {
  itemId: string
  key: CatalogKey
  /** The media key of the work: the film, the series (for an episode too) or the book. */
  mediaKey: string
  /** When its card was last read; null when it was never read from its source. */
  refreshedAt: number | null
}

/** An item the calendar shows on its day: a film's release or an episode's air date. */
export interface CalendarItemRecord {
  /** The film's or the series' item. */
  titleItemId: string
  kind: 'movie' | 'tv'
  tmdbId: number
  title: string
  posterPath: string | null
  genres: string[]
  date: string
  seasonNumber: number | null
  episodeNumber: number | null
  episodeTitle: string | null
  /** The instant the episode airs, when it is known. */
  airTime: string | null
  /** Which release of a film this is; null for an episode. */
  release: CalendarMovieRelease | null
  /** The episode is its season's last; false for a film. */
  seasonFinale: boolean
  /** The library holds the film or the episode. */
  held: boolean
}

/** A virtual work nothing in the library refers to, which only another module may still need. */
export interface UnreferencedItem {
  itemId: string
  mediaKey: string
}

/** A book's card, as its ebook's item keeps it. */
export interface BookCardRecord {
  title: string
  year: number | null
  details: CardDetails
}

export interface ItemCardsRepo {
  /** The cards of films and series the catalog knows, by media key; a title it does not know is absent. */
  titleCards(titles: ReadonlyArray<{ kind: 'movie' | 'tv'; tmdbId: number }>): Promise<Map<string, TitleCardRecord>>
  /** The cards of books the catalog knows, by media key. */
  bookCards(mediaKeys: readonly string[]): Promise<Map<string, BookCardRecord>>
  /**
   * Items whose card is due, oldest first: works (films, series, books) and held episodes read
   * before `before`, a series still airing before `airingBefore`, and any never read. With
   * `itemIds`, those items only, due or not.
   */
  listDue(
    filter: { before: number; airingBefore: number; itemIds?: readonly string[] },
    limit: number,
  ): Promise<DueItem[]>
  /** Records a failed read: the item counts as read at `refreshedAt`, which puts its next read off. */
  deferRefresh(itemId: string, refreshedAt: number): Promise<void>
  /** Films released and episodes airing from `from` to `to`, of these films and series. */
  calendar(input: {
    movieItemIds: readonly string[]
    seriesItemIds: readonly string[]
    from: string
    to: string
  }): Promise<CalendarItemRecord[]>
  /**
   * Virtual works created before `createdBefore` that no member marked or listed, nor holds any
   * part of: what the library itself no longer needs. Requests and follows are another module's,
   * so the caller checks those before removing one.
   */
  listUnreferenced(createdBefore: number, limit: number): Promise<UnreferencedItem[]>
  /** Removes works and everything under them. */
  remove(itemIds: readonly string[]): Promise<void>
}

// ─── Subtitle sites and the translator ───

export interface SubtitleQuery {
  kind: 'movie' | 'episode'
  tmdbId: number
  imdbId: string | null
  title: string | null
  originalTitle: string | null
  year: number | null
  seasonNumber: number | null
  episodeNumber: number | null
  /** The library file's name, its release. */
  fileName: string
}

export interface SubtitleCandidate extends SubtitleCandidateInfo {
  source: SubtitleSourceId
  /** The site's id for the subtitle file. */
  ref: string
  /** For a season pack: the episode to take from it, as S01E02. */
  episodeTag: string | null
}

/** A subtitle site. Each method throws SubtitleQuotaError when the site's quota is used up. */
export interface SubtitleProvider {
  search(credentials: SubtitleSourceCredentials, query: SubtitleQuery): Promise<SubtitleCandidate[]>
  /** The subtitle file itself: its name (for the format) and bytes. */
  download(
    credentials: SubtitleSourceCredentials,
    candidate: SubtitleCandidate,
  ): Promise<{ fileName: string; bytes: Uint8Array }>
}

export class SubtitleQuotaError extends Error {
  constructor(
    message: string,
    public readonly resetAt: string | null,
  ) {
    super(message)
    this.name = 'SubtitleQuotaError'
  }
}

export interface SubtitleTranslationConfig {
  baseUrl: string
  apiKey: string
  model: string
}

/** An OpenAI-compatible chat API that translates subtitle lines. */
export interface SubtitleTranslator {
  /** The lines in the target language, one for each line given. */
  translate(
    config: SubtitleTranslationConfig,
    lines: readonly string[],
    target: 'zh-Hans' | 'zh-Hant',
  ): Promise<string[]>
}

/** What the library module gives the rest of the server. */
export interface Library {
  libraryCatalog: LibraryCatalog
  libraryVideoItems: LibraryVideoItems
  itemCards: ItemCardsRepo
  scannedFiles: ScannedFiles
  collectionsRebuild: CollectionsRebuild
  mediaFilesRepo: MediaFilesRepo
  musicLibraryRepo: MusicLibraryRepo
  bookLibraryRepo: BookLibraryRepo
  bookAnnotationsRepo: BookAnnotationsRepo
  playStateRepo: PlayStateRepo
  memberStateRepo: MemberStateRepo
  songsRepo: SongsRepo
  songListsRepo: SongListsRepo
  playlistsRepo: PlaylistsRepo
  collectionsRepo: CollectionsRepo
  mediaSegments: MediaSegmentsGateway
  subtitlesRepo: SubtitlesRepo
  fetchedSubtitlesRepo: FetchedSubtitlesRepo
  unidentifiedFilesRepo: UnidentifiedFilesRepo
}
