// The library module (ADR 0024): the catalog of items and the files that make an item held, a
// member's state on items, lists, scans' unidentified files, subtitles and annotations. It is the
// only module that touches airfin-core's jf_ tables.
import type {
  BookAnnotationsRepo,
  BookLibraryRepo,
  CollectionsRebuild,
  CollectionsRepo,
  FetchedSubtitlesRepo,
  LibraryCatalog,
  LibraryVideoItems,
  MediaFilesRepo,
  MediaSegmentsGateway,
  MusicLibraryRepo,
  PlaylistsRepo,
  PlayStateRepo,
  ScannedFiles,
  SubtitlesRepo,
  UnidentifiedFilesRepo,
} from './ports'

export {
  albumKey,
  albumTrackKey,
  artistKey,
  BOOK_ITEM_PROVIDERS,
  bookKey,
  bookOfExternalId,
  type CatalogItemType,
  type CatalogKey,
  type ExternalId,
  episodeKey,
  movieKey,
  PROVIDERS,
  seriesKey,
} from './domain/item-keys'
export type * from './ports'

/** What the library module gives the rest of the server. */
export interface Library {
  libraryCatalog: LibraryCatalog
  libraryVideoItems: LibraryVideoItems
  scannedFiles: ScannedFiles
  collectionsRebuild: CollectionsRebuild
  mediaFilesRepo: MediaFilesRepo
  musicLibraryRepo: MusicLibraryRepo
  bookLibraryRepo: BookLibraryRepo
  bookAnnotationsRepo: BookAnnotationsRepo
  playStateRepo: PlayStateRepo
  playlistsRepo: PlaylistsRepo
  collectionsRepo: CollectionsRepo
  mediaSegments: MediaSegmentsGateway
  subtitlesRepo: SubtitlesRepo
  fetchedSubtitlesRepo: FetchedSubtitlesRepo
  unidentifiedFilesRepo: UnidentifiedFilesRepo
}
