// The library module (ADR 0024): the catalog of items and the files that make an item held, a
// member's state on items, lists, the storage scans that file what a storage holds and the files
// they could not identify, the storages' usage, subtitles and annotations. It is the only module
// that touches airfin-core's jf_ tables. It files what a download archived on `download.archived`
// and publishes `file.filed` (ADR 0025).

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
export { isAnimation } from './domain/library-title'
export { likedSongsListId } from './domain/liked-songs'
export { bookLibraryLinks } from './http/book-library'
export type { LibraryEnv } from './http/env'
export { playTicketSecret } from './http/media-files'
export { musicLibraryLinks } from './http/music-library'
export {
  bookLibraryRoutes,
  collectionRoutes,
  libraryRoutes,
  mediaFileRoutes,
  memberMetadataRoutes,
  metadataSettingRoutes,
  musicLibraryRoutes,
  playbackRoutes,
  playlistRoutes,
  publicPlayRoutes,
  subtitleRoutes,
} from './http/routes'
export { storageScanRoutes } from './http/storage-scans'
export type * from './ports'
export { SubtitleQuotaError } from './ports'
export { createMemoryLibraryCatalog, type MemoryLibraryCatalog } from './testing'
export { getLibraryBook, listLibraryBooks } from './usecases/book-files'
export { reconcileCollections } from './usecases/collections'
export type { ItemKeepers, LibraryDeps, LibraryMediaKinds } from './usecases/deps'
export { type FilingDeps, fileStoredObject, type StorageScanDeps } from './usecases/files'
export {
  describeTitleSoon,
  followedSeriesItem,
  followSeries,
  refreshItemCards,
  removeUnreferencedItems,
} from './usecases/item-refresh'
export * from './usecases/kinds'
export { fileArchivedFile, fileDownloadedFile, fileFiled, storedFilePlayback } from './usecases/library-files'
export { saveLibraryState, setWatchedState } from './usecases/member-state'
export { enrichMediaExtras, refreshLibraryMetadata } from './usecases/metadata'
export { backfillMusicArtwork, type MusicLibraryLinks } from './usecases/music-files'
export { type MusicLibraryPageState, readMusicLibraryState } from './usecases/music-page-state'
export {
  deleteSongList,
  LIKED_SONGS,
  type ListSource,
  listSongLists,
  readSongList,
  removeFavoriteSong,
  type ServiceSong,
  type SongFetchState,
  setFavoriteSong,
  songInput,
  songItem,
  songListSummary,
  songListTrack,
} from './usecases/song-lists'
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
