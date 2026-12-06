// What sets films and series, music and books apart, behind one interface (ADR 0024): how a
// download is laid out in storage, where a stored file goes in the library, and what a request
// searches the indexers for. Code that archives, files or searches asks a kind and never
// branches on what the work is.

import type { ArchiveSubject } from '@server/domain/archive-layout'
import type { ArchivedFile } from '@server/domain/media-file'
import type { CatalogKey, FilePlacement } from '@server/modules/library'
import type { FulfilmentTarget } from '@shared/fulfilment-rules'
import type {
  BookFormat,
  IndexerMediaKind,
  StorageScanCollectionType,
  StorageScanFileMatch,
  StorageScanFileMedia,
} from '@shared/types'
import type { Deps } from '../deps'
import type { DownloadRecord, IndexerSearchInput, RequestRecord } from '../ports'

/** Where a stored file came from, which says what is known of it. */
export type FileSource =
  /** A file of a download, archived under the download's media key. */
  | { from: 'download'; file: ArchivedFile }
  /** A file a storage scan found, known only by its path. */
  | { from: 'scan'; collectionType: StorageScanCollectionType; path: string; media: StorageScanFileMedia | null }
  /** A file an administrator matched to a title by hand. */
  | { from: 'match'; match: StorageScanFileMatch; path: string }

/** What to search the indexers for, to fulfil a request. */
export interface SearchPlan {
  mediaKind: IndexerMediaKind
  target: FulfilmentTarget
  inputs: IndexerSearchInput[]
  /** The title is not out yet, so finding nothing is expected. */
  unreleased: boolean
  display: { title: string; year: string | null; imageUrl: string | null }
}

/** What a request's search is for: a season's episode, or a book's format. */
export interface SearchWanted {
  episode?: { number: number; episodeCount: number | null }
  bookFormat: BookFormat
}

export interface MediaKind {
  readonly id: 'video' | 'music' | 'book'
  /** Whether a download's files are this kind's, by its media key and what it asked for. */
  owns(download: { mediaKey: string; category?: string | null }): boolean
  /** How a download's files are laid out in storage; null when the download is not this kind's. */
  archiveSubject(deps: Deps, download: DownloadRecord): Promise<ArchiveSubject | null>
  /**
   * Where a stored file goes in the library, reading the work's card and its children when the
   * catalog does not know them yet; null for a file this kind does not file (not its kind of
   * file, or a work it cannot name).
   */
  locate(deps: Deps, source: FileSource): Promise<FilePlacement | null>
  /** What a request for one of this kind's works searches for. */
  searchPlan(
    deps: Deps,
    request: Pick<RequestRecord, 'mediaKey' | 'seasonNumber'>,
    wanted: SearchWanted,
  ): Promise<SearchPlan>
  /** The item the library holds a work as; null for a key that is not this kind's. */
  itemKey(mediaKey: string, format?: BookFormat): CatalogKey | null
}
