// The requests face of a media kind (ADR 0024, decision 9): what item a request names, how it is
// fetched and what a completed one still looks for. It stands on the kind's library and
// acquisition faces. Code that requests or fulfils asks a kind and never branches on what the
// work is.

import type { Env } from '@server/env'
import type {
  AcquisitionKindDeps,
  DownloadRecord,
  FulfilmentSearchOutcome,
  SearchPlan,
} from '@server/modules/acquisition'
import type { CatalogKey, MediaFilesRepo } from '@server/modules/library'
import type { FulfilmentRules, FulfilmentTarget, RejectionSummary, ReleasePick } from '@shared/fulfilment-rules'
import type { BookFormat, FulfilmentMessage, RequestKind as RequestQuotaKind } from '@shared/types'
import type { RequestFulfilmentPatch, RequestRecord } from '../../ports'

/** What a kind's requests face reads: what its acquisition face does, and the files the library holds. */
export type RequestKindDeps = AcquisitionKindDeps & { mediaFilesRepo: MediaFilesRepo }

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

/** A MusicBrainz song to fetch: its recording, the album it is filed under, and what a source must match. */
export interface WantedSong {
  recordingMbid: string
  albumKey: string
  title: string
  artists: string[]
  lengthMs: number | null
  disambiguation: string | null
}

/** A request as fulfilment looks at it, under the instance's rules. */
export interface RequestView {
  deps: RequestKindDeps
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
  /**
   * Starts downloading the song from the first music source that serves it in full, for the
   * request; null when no source has it.
   */
  startSong(song: WantedSong, idempotencyKey: string): Promise<DownloadRecord | null>
  /** Waits (or fails) with a message, telling the administrators once when it needs a hand. */
  settle(
    outcome: { kind: 'waiting' | 'failed'; message: FulfilmentMessage },
    nextSearchAt: number | null,
    detail?: RejectionSummary | null,
  ): Promise<FulfilmentOutcome>
}

export interface RequestKind {
  readonly id: 'video' | 'music' | 'book'
  /** The kinds of request, as quotas count them, that ask for this kind's works. */
  readonly requestKinds: readonly RequestQuotaKind[]
  /**
   * What the rules preview searches against: the newest request of `requestKind`, or, while there
   * is none, the work `mediaKey` names (null when the kind has no such work).
   */
  readonly preview: { requestKind: RequestQuotaKind; mediaKey: string | null }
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
  describeRequested(deps: RequestKindDeps, target: RequestTarget): Promise<string>
  /** Items besides the requested one that complete the request once the library holds any of them. */
  alsoCompletedBy(request: RequestRecord): CatalogKey[]
  /** What an administrator's search for a request's release covers, best first. */
  requestPlans(deps: RequestKindDeps, request: RequestRecord): Promise<SearchPlan[]>
  /** Fetches what an approved request still lacks. */
  fulfil(run: FulfilmentRun): Promise<FulfilmentOutcome>
  /** Looks for what a completed request may still get: a better release, or a format the library lacks. */
  followUp(run: FulfilmentRun): Promise<FulfilmentOutcome>
  /** When a completed request is next looked at by `followUp`; null when never. */
  followUpAt(view: RequestView): Promise<number | null>
  /** The category a request's download of a release is filed under; null for the kind's own. */
  downloadCategory(request: RequestRecord, releaseTitle: string, target: FulfilmentTarget | null): string | null
}
