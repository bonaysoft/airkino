// What sets films and series, music and books apart, behind one interface (ADR 0024): how a
// download is laid out in storage, where a stored file goes in the library, what item a request
// names and how it is fetched. Code that archives, files, requests or fulfils asks a kind and
// never branches on what the work is.

import type { ArchiveSubject } from '@server/domain/archive-layout'
import type { ArchivedFile } from '@server/domain/media-file'
import type { Env } from '@server/env'
import type { CatalogCard, CatalogKey, DueItem, FilePlacement } from '@server/modules/library'
import type { FulfilmentRules, FulfilmentTarget, RejectionSummary, ReleasePick } from '@shared/fulfilment-rules'
import type {
  BookFormat,
  FulfilmentMessage,
  IndexerMediaKind,
  MusicAlbumDetails,
  MusicRecordingDetails,
  StorageScanCollectionType,
  StorageScanFileMatch,
  StorageScanFileMedia,
} from '@shared/types'
import type { Deps } from '../deps'
import type { FulfilmentSearchOutcome } from '../indexers'
import type { DownloadRecord, IndexerSearchInput, RequestFulfilmentPatch, RequestRecord } from '../ports'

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
  /**
   * The item a member marks or lists a work on: the one the library holds or will hold it as, made
   * virtual with its card when the catalog does not know it yet. A book takes the `card` its page
   * already read, and an album or a song the details already read, in place of reading them again.
   */
  itemOf(deps: Deps, mediaKey: string, options?: ItemOfOptions): Promise<string>
  /**
   * Reads an item's card again from its source and writes it on the item: for a series, also the
   * air dates of its episodes around today, as virtual items until held. Throws when the source
   * cannot be read.
   */
  refresh(deps: Deps, item: DueItem): Promise<void>

  // ─── Requests ─────────────────────────────────────────────────────────────

  /**
   * The item a request names: a film, a season, an album, a song, a book's ebook (the book asked
   * for whole) or its audiobook. Null for a work that is not this kind's; RequestItemInvalidError
   * for one of its works that cannot be asked for so (a series without a season).
   */
  requestedItem(target: RequestTarget): CatalogKey | null
  /**
   * Puts a requested item in the catalog with what tells whether the library holds it: an
   * album's tracks, a season's episodes. Returns the item's id.
   */
  describeRequested(deps: Deps, target: RequestTarget): Promise<string>
  /** Items besides the requested one that complete the request once the library holds any of them. */
  alsoCompletedBy(request: RequestRecord): CatalogKey[]
  /** What an administrator's search for a request's release covers, best first. */
  requestPlans(deps: Deps, request: RequestRecord): Promise<SearchPlan[]>
  /** Fetches what an approved request still lacks. */
  fulfil(run: FulfilmentRun): Promise<FulfilmentOutcome>
  /** Looks for what a completed request may still get: a better release, or a format the library lacks. */
  followUp(run: FulfilmentRun): Promise<FulfilmentOutcome>
  /** When a completed request is next looked at by `followUp`; null when never. */
  followUpAt(view: RequestView): Promise<number | null>
  /** The category a request's download of a release is filed under; null for the kind's own. */
  downloadCategory(request: RequestRecord, releaseTitle: string, target: FulfilmentTarget | null): string | null
}

/** A work a member asks for, as the API names it. */
export interface RequestTarget {
  mediaKey: string
  /** A series: the season asked for. */
  seasonNumber?: number
  /** A book: an audiobook, or the book whole (the default). */
  bookFormat?: BookFormat
  /** A song: the album it is filed under, when the caller already matched it (a playlist's song). */
  albumKey?: string
}

export type FulfilmentOutcome =
  | { kind: 'started'; downloadIds: string[] }
  | { kind: 'waiting'; message: FulfilmentMessage }
  | { kind: 'failed'; message: FulfilmentMessage }
  | { kind: 'skipped' }

/** What a search found: the release the rules picked, if any, and the plan it searched. */
export interface Found {
  plan: SearchPlan
  outcome: FulfilmentSearchOutcome<ReleasePick>
}

/** A request as fulfilment looks at it, under the instance's rules. */
export interface RequestView {
  deps: Deps
  request: RequestRecord
  rules: FulfilmentRules
  now: number
  /** How long until a request that found nothing is searched again. */
  interval: number
  /** The downloads that fetch for the request, newest first. */
  downloads(): Promise<DownloadRecord[]>
  /** Records how this look at the request went. */
  note(patch: RequestFulfilmentPatch): Promise<void>
  /** Completes the request when the library holds what it asks for; true when it did. */
  completeIfHeld(): Promise<boolean>
}

/** One automatic search of a request, with the steps every kind fetches by. */
export interface FulfilmentRun extends RequestView {
  env: Env
  /** Searches the indexers for a plan; `rules` narrows what is taken (an upgrade's tiers). */
  search(plan: SearchPlan, rules?: FulfilmentRules): Promise<Found>
  /** Searches the plans in turn until one finds a release, or the indexers cannot be reached. */
  find(plans: readonly SearchPlan[]): Promise<Found>
  /** Starts the found release's download for the request; `attempt` tells its downloads apart. */
  start(found: Found, attempt: string): Promise<DownloadRecord>
  /** Starts the found release, or waits with why nothing was found. */
  take(found: Found): Promise<FulfilmentOutcome>
  /** Waits (or fails) with a message, telling the administrators once when it needs a hand. */
  settle(
    outcome: { kind: 'waiting' | 'failed'; message: FulfilmentMessage },
    nextSearchAt: number | null,
    detail?: RejectionSummary | null,
  ): Promise<FulfilmentOutcome>
}

export interface ItemOfOptions {
  format?: BookFormat
  card?: CatalogCard
  /** An album's or a song's details, as a request read them. */
  read?: { album?: MusicAlbumDetails & { degraded: boolean }; song?: MusicRecordingDetails }
}
