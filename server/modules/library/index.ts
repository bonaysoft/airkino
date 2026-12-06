// The library module (ADR 0024, ADR 0025): the catalog of items and the files that make an item
// held, the storage scans that file what a storage holds and the files they could not identify,
// the storages' usage and subtitles. It writes airfin-core's jf_ tables but those of a member's
// state, which are the shelf's. It files what a download archived on `download.archived` and
// publishes `file.filed`.

export {
  albumKey,
  artistKey,
  authorKey,
  bookKey,
  type CatalogItemType,
  type CatalogKey,
  episodeKey,
  MARKED_WORK_TYPES,
  type MarkedWorkType,
  movieKey,
  PROVIDERS,
  seriesKey,
  WORK_KEY_PROVIDERS,
  workMediaKey,
} from './domain/item-keys'
export { type LibraryResourceIdentity, toLibraryResource } from './domain/library-resource'
export { isAnimation } from './domain/library-title'
export { bookLibraryLinks } from './http/book-library'
export { playTicketSecret } from './http/media-files'
export { musicLibraryLinks } from './http/music-library'
export {
  bookLibraryRoutes,
  libraryRoutes,
  mediaFileRoutes,
  memberMetadataRoutes,
  metadataSettingRoutes,
  musicLibraryRoutes,
  playbackRoutes,
  publicPlayRoutes,
  subtitleRoutes,
} from './http/routes'
export { libraryFileId } from './http/schemas'
export { storageScanRoutes } from './http/storage-scans'
export type {
  BookCardRecord,
  BookPlace,
  CardDetails,
  CatalogCard,
  CatalogEntries,
  CatalogEntry,
  CatalogItemView,
  CatalogNode,
  FilePlacement,
  ItemCardsRepo,
  Library,
  LibraryCatalog,
  LibraryCollection,
  LibraryFileRecord,
  MediaFileRecord,
  MediaFilesRepo,
  MediaSegment,
  SongInput,
  SongRecord,
  SongsRepo,
  TitleCardRecord,
  UnreferencedItem,
} from './ports'
export type { MemoryLibraryCatalog } from './testing'
export { type BookLibraryLinks, bookFormatItem, getHeldBook, listHeldBooks, toProgress } from './usecases/book-files'
export type { LibraryDeps } from './usecases/deps'
export {
  describeTitleSoon,
  followedSeriesItem,
  followSeries,
  listUnneededWorks,
  refreshTitleSoon,
  removeWorks,
} from './usecases/item-refresh'
export { kindOfItem } from './usecases/kinds'
export { type BookLibraryKind, bookCard, createBookLibraryKind, downloadBookFormat } from './usecases/kinds/book'
export type { ItemOfOptions, LibraryKind, LibraryKindDeps, LibraryKindReads } from './usecases/kinds/kind'
export { completeAlbumCover, createMusicLibraryKind, isAlbumKey, type MusicLibraryKind } from './usecases/kinds/music'
export { describeSeason, seasonKey, videoLibraryKind } from './usecases/kinds/video'
export { fileDownloadedFile, fileFiled } from './usecases/library-files'
export { enrichMediaExtras, refreshLibraryMetadata } from './usecases/metadata'
export { claimMetadataRead } from './usecases/metadata-read-lease'
export {
  getLibraryAlbum,
  listArtistLibrary,
  listLibraryAlbums,
  listLibraryTracks,
  type MusicLibraryLinks,
} from './usecases/music-files'
export { runStorageScanJob } from './usecases/storage-scans'
export { storageUsage } from './usecases/storage-usage'
export {
  deriveStremioToken,
  InvalidStremioTicketError,
  issueStremioTicket,
  type LiveTicket,
  type PlayTicket,
  verifyStremioTicket,
} from './usecases/stremio-ticket'
export { searchSubtitles } from './usecases/subtitles'
export { imageUrl, mediaCard, titleCard, titleCards } from './usecases/title-cards'
