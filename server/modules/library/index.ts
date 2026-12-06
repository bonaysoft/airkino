// The library module (ADR 0024, ADR 0025): the catalog of items and the files that make an item
// held, the storage scans that file what a storage holds and the files they could not identify,
// the storages' usage and subtitles. It writes airfin-core's jf_ tables but those of a member's
// state, which are the shelf's. It files what a download archived on `download.archived` and
// publishes `file.filed`.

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
  WORK_KEY_PROVIDERS,
  workMediaKey,
} from './domain/item-keys'
export { type LibraryResourceIdentity, toLibraryResource } from './domain/library-resource'
export { isAnimation } from './domain/library-title'
export { bookLibraryLinks } from './http/book-library'
export type { LibraryEnv } from './http/env'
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
export type * from './ports'
export { SubtitleQuotaError } from './ports'
export { createMemoryLibraryCatalog, type MemoryLibraryCatalog } from './testing'
export {
  type BookLibraryLinks,
  type BookPlaces,
  bookFormatItem,
  getHeldBook,
  listHeldBooks,
  toProgress,
} from './usecases/book-files'
export type { ItemKeepers, LibraryDeps, LibraryMediaKinds } from './usecases/deps'
export { type FilingDeps, fileStoredObject, type StorageScanDeps } from './usecases/files'
export {
  describeTitleSoon,
  followedSeriesItem,
  followSeries,
  refreshItemCards,
  refreshTitleSoon,
  removeUnreferencedItems,
} from './usecases/item-refresh'
export * from './usecases/kinds'
export { fileArchivedFile, fileDownloadedFile, fileFiled, storedFilePlayback } from './usecases/library-files'
export { enrichMediaExtras, refreshLibraryMetadata } from './usecases/metadata'
export { claimMetadataRead } from './usecases/metadata-read-lease'
export {
  getLibraryAlbum,
  listArtistLibrary,
  listLibraryAlbums,
  listLibraryTracks,
  type MusicLibraryLinks,
} from './usecases/music-files'
export { runStorageScanJob, type StorageScanRecord } from './usecases/storage-scans'
export { storageUsage } from './usecases/storage-usage'
export {
  deriveStremioToken,
  InvalidStremioTicketError,
  issueStremioTicket,
  type LiveTicket,
  type PlayTicket,
  verifyStremioTicket,
} from './usecases/stremio-ticket'
export { searchSubtitles, updateSubtitlePreferences } from './usecases/subtitles'
export { imageUrl, mediaCard, type TitleRef, titleCard, titleCards } from './usecases/title-cards'
