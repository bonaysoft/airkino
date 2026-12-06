// The library's face of a media kind (ADR 0024, decision 9): where a stored file goes in the
// catalog, the item a work is held as, and how an item's card is read again. The acquisition and
// requests modules give each kind a face of their own over this one. Code that files or lists
// asks a kind and never branches on what the work is.

import type { ArchivedFile } from '@server/kernel/domain/media-file'
import type { Identity } from '@server/modules/identity'
import type { Metadata } from '@server/modules/metadata'
import type { Platform } from '@server/modules/platform'
import type { BookFormat, StorageScanCollectionType, StorageScanFileMatch } from '@shared/types/library'
import type { BookDetails, MusicAlbumDetails, MusicRecordingDetails } from '@shared/types/metadata'
import type { StorageScanFileMedia } from '@shared/types/storage'
import type { CatalogKey } from '../../domain/item-keys'
import type {
  CatalogCard,
  DueItem,
  FilePlacement,
  LibraryCatalog,
  MusicLibraryRepo,
  ScannedFiles,
  SongsRepo,
} from '../../ports'

/** What a kind's library face reads: the catalog, and the metadata sources a card comes from. */
export type LibraryKindDeps = Pick<Platform, 'siteSettings'> &
  Pick<Identity, 'userSettings'> &
  Metadata & {
    libraryCatalog: LibraryCatalog
    scannedFiles: ScannedFiles
    musicLibraryRepo: MusicLibraryRepo
    songsRepo: SongsRepo
  }

/**
 * The reads of a work's details that are the metadata module's (a book, an album, a
 * song); `composition.ts` passes them in.
 */
export interface LibraryKindReads {
  book(deps: LibraryKindDeps, mediaKey: string): Promise<BookDetails>
  musicAlbum(deps: LibraryKindDeps, mediaKey: string): Promise<MusicAlbumDetails & { degraded: boolean }>
  musicRecording(deps: LibraryKindDeps, mediaKey: string): Promise<MusicRecordingDetails>
}

/** Where a stored file came from, which says what is known of it. */
export type FileSource =
  /** A file of a download, archived under the download's media key. */
  | { from: 'download'; file: ArchivedFile }
  /** A file a storage scan found, known only by its path. */
  | { from: 'scan'; collectionType: StorageScanCollectionType; path: string; media: StorageScanFileMedia | null }
  /** A file an administrator matched to a title by hand. */
  | { from: 'match'; match: StorageScanFileMatch; path: string }

export interface ItemOfOptions {
  format?: BookFormat
  card?: CatalogCard
  /** An album's or a song's details, as a request read them. */
  read?: { album?: MusicAlbumDetails & { degraded: boolean }; song?: MusicRecordingDetails }
}

export interface LibraryKind {
  readonly id: 'video' | 'music' | 'book'
  /** Whether a download's files are this kind's, by its media key and what it asked for. */
  owns(download: { mediaKey: string; category?: string | null }): boolean
  /**
   * Where a stored file goes in the library, reading the work's card and its children when the
   * catalog does not know them yet; null for a file this kind does not file (not its kind of
   * file, or a work it cannot name).
   */
  locate(deps: LibraryKindDeps, source: FileSource): Promise<FilePlacement | null>
  /** The item the library holds a work as; null for a key that is not this kind's. */
  itemKey(mediaKey: string, format?: BookFormat): CatalogKey | null
  /**
   * The item a member marks or lists a work on: the one the library holds or will hold it as, made
   * virtual with its card when the catalog does not know it yet. A book takes the `card` its page
   * already read, and an album or a song the details already read, in place of reading them again.
   */
  itemOf(deps: LibraryKindDeps, mediaKey: string, options?: ItemOfOptions): Promise<string>
  /**
   * Reads an item's card again from its source and writes it on the item: for a series, also the
   * air dates of its episodes around today, as virtual items until held. Throws when the source
   * cannot be read.
   */
  refresh(deps: LibraryKindDeps, item: DueItem): Promise<void>
}
