// What the requests module keeps and gives back (ADR 0024): a request names one item of the
// library's catalog, and the downloads that fetch for it name it back.
import type { CatalogItemType, LibraryCatalog } from '@server/modules/library'
import type { RejectionSummary } from '@shared/fulfilment-rules'
import type { RequestKind } from '@shared/types/common'
import type { BookFormat } from '@shared/types/library'
import type { RequestDownload, RequestFulfilmentState, RequestListGroup, RequestStatus } from '@shared/types/requests'

/** Who is acting on requests: administrators decide, everyone else sees only their own. */
export interface RequestActor {
  userId: string
  isAdmin: boolean
}

/** How the requested item is shown: its card in the catalog. */
export interface RequestDisplay {
  title: string
  year: string | null
  imageUrl: string | null
}

/** The latest download that fetches for a request. */
export interface RequestDownloadRecord extends RequestDownload {
  /** Who owns it: the requester, or the administrator who picked its release. */
  userId: string
  /** The release's name. */
  title: string | null
  /** The indexer automatic fulfilment found its release on. */
  indexerId: string | null
  completedAt: number | null
}

/** A request as the module keeps it, before its item is read. */
export interface RequestRow {
  id: string
  requestedByUserId: string
  requesterName: string
  itemId: string
  status: RequestStatus
  rejectionReason: string | null
  /** The newest of the downloads that fetch for it. */
  download: RequestDownloadRecord | null
  subscriptionId: string | null
  fulfilment: RequestFulfilmentState | null
  fulfilmentMessage: string | null
  fulfilmentDetail: RejectionSummary | null
  lastSearchedAt: number | null
  nextSearchAt: number | null
  nextAirDate: string | null
  createdAt: number
  updatedAt: number
}

/** A request with the item it asks for. */
export interface RequestRecord extends Omit<RequestRow, 'download'> {
  itemType: CatalogItemType
  /** The kind of weekly quota it counts against. */
  kind: RequestKind
  /** The media key of the item's work; a season's is its series'. */
  mediaKey: string
  seasonNumber: number | null
  /** `audiobook` for an audiobook asked for on its own; null for a book asked for whole, or anything else. */
  bookFormat: BookFormat | null
  display: RequestDisplay
  /** The newest of the downloads that fetch for it. */
  download: RequestDownloadRecord | null
  downloadId: string | null
  downloadOwnerId: string | null
  /** The release its newest download fetches. */
  release: { title: string; indexerId: string | null; grade: string | null } | null
}

export interface NewRequestRow {
  id: string
  requestedByUserId: string
  itemId: string
  createdAt: number
  /** `approved` when the requester's policy approves on their behalf. */
  status: 'pending' | 'approved'
  /** The follow that requests it. */
  subscriptionId: string | null
}

export interface RequestFulfilmentPatch {
  fulfilment: RequestFulfilmentState | null
  fulfilmentMessage: string | null
  /** Cleared unless given: it describes the search this patch records. */
  fulfilmentDetail?: RejectionSummary | null
  lastSearchedAt: number | null
  nextSearchAt: number | null
  nextAirDate?: string | null
}

export interface RequestListInput {
  requestedByUserId?: string
  status?: RequestStatus
  group?: RequestListGroup
  page: number
  pageSize: number
}

/** The requests table, by item id. */
export interface RequestRows {
  /** Returns null when the item already has an open request. */
  create(input: NewRequestRow): Promise<RequestRow | null>
  get(id: string): Promise<RequestRow | null>
  /** The item's open (pending or approved) request, whoever made it. */
  findOpen(itemId: string): Promise<RequestRow | null>
  list(input: RequestListInput): Promise<{ items: RequestRow[]; total: number }>
  /** Moves a request out of `from`; returns null when it is no longer in that state. */
  transition(
    id: string,
    from: RequestStatus,
    patch: { status: RequestStatus; rejectionReason?: string | null },
    now: number,
  ): Promise<RequestRow | null>
  /** Records the outcome of an automatic search. */
  setFulfilment(id: string, patch: RequestFulfilmentPatch, now: number): Promise<void>
  /**
   * A follow ended: withdraws its requests that are not downloading (pending, or approved with
   * no download running). Returns the ids withdrawn.
   */
  withdrawForSubscription(subscriptionId: string, now: number): Promise<string[]>
  /** Records that these open requests of the follower were made by the follow. */
  adoptForSubscription(subscriptionId: string, requestIds: readonly string[], now: number): Promise<void>
  /** Live approved or completed requests whose next search is due, oldest first. */
  listDue(now: number, limit: number): Promise<RequestRow[]>
  /** The member's requests for these items, newest first; withdrawn ones only when asked. */
  listForRequester(
    requestedByUserId: string,
    itemIds: readonly string[],
    options?: { includeWithdrawn?: boolean },
  ): Promise<RequestRow[]>
  /** Each item's open request whoever made it, then the viewer's own closed ones, each newest first. */
  listForItems(viewerUserId: string, itemIds: readonly string[]): Promise<RequestRow[]>
  /** Every open (pending or approved) request. */
  listOpen(): Promise<RequestRow[]>
  /** The live requests these downloads fetch for. */
  listByDownloads(downloadIds: readonly string[]): Promise<RequestRow[]>
  /**
   * Withdrawn requests whose downloads still fetch for their requester (`downloads.for_user_id`),
   * because acquisition did not hear of the withdrawal: their ids, at most `limit`.
   */
  listWithdrawnStillFetched(limit: number): Promise<string[]>
  /** The requester's live requests since `since` that were not rejected: the item each asks for and when. */
  listMadeSince(requestedByUserId: string, since: number): Promise<Array<{ itemId: string; createdAt: number }>>
  /** How many live requests each user made since `since`, by user id. */
  countMadeSinceByUser(since: number): Promise<Map<string, number>>
  /** Of these works, the ones a request, open or not, names: the work itself or anything under it. */
  keptItems(itemIds: readonly string[]): Promise<Set<string>>
  /** Withdraws the requester's own request while it is in one of `statuses`. */
  withdraw(id: string, requestedByUserId: string, now: number, statuses?: readonly RequestStatus[]): Promise<boolean>
}

/** The library's catalog, as requests read their items from it. */
export type RequestItems = Pick<LibraryCatalog, 'views' | 'itemIdsOf'>

/**
 * Requests with their items. The calls that name works take their media keys: a series' names
 * its seasons, a book's its ebook and its audiobook.
 */
export interface RequestsRepo {
  /** Returns null when the item already has an open request. */
  create(input: NewRequestRow): Promise<RequestRecord | null>
  get(id: string): Promise<RequestRecord | null>
  findOpen(itemId: string): Promise<RequestRecord | null>
  list(input: RequestListInput): Promise<{ items: RequestRecord[]; total: number }>
  transition(
    id: string,
    from: RequestStatus,
    patch: { status: RequestStatus; rejectionReason?: string | null },
    now: number,
  ): Promise<RequestRecord | null>
  setFulfilment(id: string, patch: RequestFulfilmentPatch, now: number): Promise<void>
  withdrawForSubscription(subscriptionId: string, now: number): Promise<string[]>
  adoptForSubscription(subscriptionId: string, requestIds: readonly string[], now: number): Promise<void>
  listDue(now: number, limit: number): Promise<RequestRecord[]>
  listForRequester(
    requestedByUserId: string,
    mediaKeys: readonly string[],
    options?: { includeWithdrawn?: boolean },
  ): Promise<RequestRecord[]>
  listForItems(viewerUserId: string, mediaKeys: readonly string[]): Promise<RequestRecord[]>
  /** Every open request for items of these types, so an artist's or author's page can mark its works being got. */
  listOpenOfTypes(types: readonly CatalogItemType[]): Promise<RequestRecord[]>
  listByDownloads(downloadIds: readonly string[]): Promise<RequestRecord[]>
  listWithdrawnStillFetched(limit: number): Promise<string[]>
  /** The requester's live requests since `since` that were not rejected: the kind of each and when. */
  listMadeSince(requestedByUserId: string, since: number): Promise<Array<{ kind: RequestKind; createdAt: number }>>
  countMadeSinceByUser(since: number): Promise<Map<string, number>>
  /** Of these works, the ones a request names, which the sweep of works nothing needs keeps. */
  keptItems(itemIds: readonly string[]): Promise<Set<string>>
  withdraw(id: string, requestedByUserId: string, now: number, statuses?: readonly RequestStatus[]): Promise<boolean>
}

/** What the requests module gives the rest of the server. */
export interface Requests {
  requestsRepo: RequestsRepo
}
