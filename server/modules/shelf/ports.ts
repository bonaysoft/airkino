// What the shelf module needs from the outside, and the records it gives back. The shelf is a
// member's state on the library's items (ADR 0025): saved and watched, the place in a film, an
// episode or a book, liked songs and song lists, playlists, collections and annotations, kept in
// airfin-core's jf_user_playback, jf_playback_history, jf_user_preferences, jf_custom_lists and
// jf_custom_list_items, and in book_annotations.

import type { BookPlace, CardDetails, CatalogEntry, MarkedWorkType, SongRecord } from '@server/modules/library'
import type { SourceTarget } from '@server/modules/metadata'
import type { BookAnnotationColor, PlaylistTitle } from '@shared/types/shelf'

/** Rebuilds the system's collections from the library. */
export interface CollectionsRebuild {
  /**
   * TMDB film series and the smart collections, unless an administrator turned them off.
   * `onlyWhenChanged` skips the work when no item changed since the last rebuild. The source is
   * null when TMDB is not configured.
   */
  reconcile(source: SourceTarget | null, options: { onlyWhenChanged: boolean }): Promise<boolean>
}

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
  /** How many films and episodes the member played since `since` (epoch ms), for the members page. */
  countPlayedSince(userId: string, since: number): Promise<number>
}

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

// ─── What a member's rows say across the shelf ──────────────────────────────

/** A member's rows on items, as the sweep of unreferenced items and a member's removal read them. */
export interface MemberRowsRepo {
  /**
   * Of these works, the ones a member's row keeps: a mark, a place or a list entry on the work or
   * anything under it. Unsaving leaves a member's row, empty, which keeps nothing.
   */
  keptItems(itemIds: readonly string[]): Promise<Set<string>>
  /** Deletes every row of a member: play state and history, preferences, and the lists they own. */
  deleteMember(userId: string): Promise<void>
}

/** Songs in members' lists, which the music sources and MusicBrainz matching read. */
export interface ListedSongsRepo {
  /** Songs in members' lists that were never looked up, or not found and looked up before `staleBefore`. */
  listToMatch(staleBefore: number, limit: number): Promise<SongRecord[]>
  /** Songs of a service in members' lists, by item id, a page after `after`. */
  listListed(provider: string, after: string | null, limit: number): Promise<SongRecord[]>
}

/** Album items whose cover is due to be read again. */
export interface DueAlbumCover {
  itemId: string
  albumKey: string
}

/** The albums whose covers are read again: those the library holds or a member saved. */
export interface AlbumCoversRepo {
  /** Held or saved albums with no cover read since `retryBefore`, or none read since `refreshBefore`. */
  listDue(due: { retryBefore: number; refreshBefore: number }, limit: number): Promise<DueAlbumCover[]>
}

/** What the shelf module gives the rest of the server. */
export interface Shelf {
  memberStateRepo: MemberStateRepo
  playStateRepo: PlayStateRepo
  bookAnnotationsRepo: BookAnnotationsRepo
  songListsRepo: SongListsRepo
  listedSongsRepo: ListedSongsRepo
  playlistsRepo: PlaylistsRepo
  collectionsRepo: CollectionsRepo
  collectionsRebuild: CollectionsRebuild
  albumCoversRepo: AlbumCoversRepo
  memberRowsRepo: MemberRowsRepo
}
