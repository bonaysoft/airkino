// The library module (ADR 0024): the catalog of items and the files that make an item held, a
// member's state on items, lists, the storage scans that file what a storage holds and the files
// they could not identify, the storages' usage, subtitles and annotations. It is the only module
// that touches airfin-core's jf_ tables.
import type {
  BookAnnotationsRepo,
  BookLibraryRepo,
  CollectionsRebuild,
  CollectionsRepo,
  FetchedSubtitlesRepo,
  ItemCardsRepo,
  LibraryCatalog,
  LibraryVideoItems,
  MediaFilesRepo,
  MediaSegmentsGateway,
  MemberStateRepo,
  MusicLibraryRepo,
  PlaylistsRepo,
  PlayStateRepo,
  ScannedFiles,
  SongListsRepo,
  SongsRepo,
  SubtitlesRepo,
  UnidentifiedFilesRepo,
} from './ports'

export {
  albumKey,
  albumTrackKey,
  artistKey,
  authorKey,
  BOOK_ITEM_PROVIDERS,
  bookKey,
  bookOfExternalId,
  type CatalogItemType,
  type CatalogKey,
  catalogKeyOf,
  type ExternalId,
  episodeKey,
  MARKED_WORK_TYPES,
  type MarkedWorkType,
  mediaKeyOfIds,
  movieKey,
  PROVIDERS,
  seriesKey,
  songAlbumKey,
  songKey,
} from './domain/item-keys'
export { likedSongsListId } from './domain/liked-songs'
export { storageScanRoutes } from './http/storage-scans'
export type * from './ports'
export { createMemoryLibraryCatalog, type MemoryLibraryCatalog } from './testing'
export { type FilingDeps, fileStoredObject, type StorageScanDeps } from './usecases/files'
export * from './usecases/kinds'
export { runStorageScanJob, type StorageScanRecord } from './usecases/storage-scans'
export { storageUsage } from './usecases/storage-usage'
export { imageUrl, mediaCard, type TitleRef, titleCard, titleCards } from './usecases/title-cards'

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
