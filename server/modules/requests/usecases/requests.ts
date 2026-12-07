import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceNotFoundError } from '@server/kernel/errors'
import { defineEvent } from '@server/modules/platform'
import { bookAuthorIdFromKey } from '@shared/book-address'
import { getMediaKeyLibraryKind, musicRequestTarget } from '@shared/media-key'
import { releaseCoversSeason } from '@shared/release-season'
import { REQUEST_KINDS, type RequestKind } from '@shared/types/common'
import type { BookFormat } from '@shared/types/library'
import type { OwnRequestPolicy, RequestListGroup, RequestStage, RequestStatus } from '@shared/types/requests'
import { QUOTA_WINDOW_MS, quotaVerdict } from '../domain/request-quota'
import {
  RequestAlreadyOpenError,
  RequestForbiddenError,
  RequestItemInvalidError,
  RequestQuotaExceededError,
  RequestSeasonMismatchError,
  RequestStateConflictError,
} from '../errors'
import { requestKindOf } from '../items'
import type { RequestActor, RequestRecord } from '../ports'
import type { Deps } from './deps'
import { requestedItem } from './kinds'
import { notifyRequest } from './notifications'

export type { RequestActor } from '../ports'
export {
  RequestAlreadyOpenError,
  RequestForbiddenError,
  RequestItemInvalidError,
  RequestQuotaExceededError,
  RequestSeasonMismatchError,
  RequestStateConflictError,
}

export interface CreateRequestInput {
  mediaKey: string
  seasonNumber?: number
  /** A book only: an ebook (the default) or an audiobook. */
  bookFormat?: BookFormat
  /** The follow that requests it, as its follower (ADR 0022); never set through the API. */
  subscriptionId?: string
  /** A song: the album it is filed under, when the caller matched it already; never set through the API. */
  albumKey?: string
}

export function requestKind(mediaKey: string): RequestKind {
  // An artist or an author is followed, not requested (ADR 0022).
  if (bookAuthorIdFromKey(mediaKey)) throw new RequestItemInvalidError('An author is followed, not requested.')
  const target = musicRequestTarget(mediaKey)
  if (target === 'artist') throw new RequestItemInvalidError('An artist is followed, not requested.')
  // A song is a music request as well as an album (ADR 0016).
  const kind = target ? 'music' : getMediaKeyLibraryKind(mediaKey)
  if (!kind) throw new RequestItemInvalidError('This item cannot be requested.')
  return kind
}

/**
 * A member asks the library to hold a work: the item it names is put in the catalog, and one
 * request is made for it. A work that already has an open request is refused, naming that request.
 */
export async function createRequest(
  deps: Deps,
  actor: RequestActor,
  input: CreateRequestInput,
): Promise<RequestRecord> {
  requestKind(input.mediaKey)
  const named = requestedItem(deps.mediaKinds.request, input)
  if (!named) throw new RequestItemInvalidError('This item cannot be requested.')
  const kind = requestKindOf(named.key.type)
  if (!kind) throw new RequestItemInvalidError('This item cannot be requested.')
  const now = Date.now()
  const policy = actor.isAdmin ? null : await deps.userSettings.get(actor.userId, 'request_policy')
  if (policy) await assertWithinQuota(deps, actor.userId, kind, policy.weeklyQuotas[kind], now)
  const itemId = await named.kind.describeRequested(deps, input)
  const approved = actor.isAdmin || Boolean(policy?.autoApprove)
  const created = await deps.requestsRepo.create({
    id: generateUuidV7(),
    requestedByUserId: actor.userId,
    itemId,
    createdAt: now,
    status: approved ? 'approved' : 'pending',
    subscriptionId: input.subscriptionId ?? null,
  })
  if (!created) {
    const open = await deps.requestsRepo.findOpen(itemId)
    throw new RequestAlreadyOpenError('This item has already been requested.', open?.id ?? null)
  }
  if (created.status === 'pending') await notifyRequest(deps, 'request-pending', created)
  return created
}

/**
 * The actor's own request policy: whether their requests start at once, and for each kind with a
 * weekly quota how many requests are left and, when none are, when the next one frees up.
 */
export async function getOwnRequestPolicy(deps: Deps, actor: RequestActor, now: number): Promise<OwnRequestPolicy> {
  if (actor.isAdmin) return { autoApprove: true, weeklyQuotas: {} }
  const policy = await deps.userSettings.get(actor.userId, 'request_policy')
  if (!policy) return { autoApprove: false, weeklyQuotas: {} }
  const limited = REQUEST_KINDS.filter((kind) => policy.weeklyQuotas[kind] !== null)
  const made = limited.length ? await deps.requestsRepo.listMadeSince(actor.userId, now - QUOTA_WINDOW_MS) : []
  const weeklyQuotas: OwnRequestPolicy['weeklyQuotas'] = {}
  for (const kind of limited) {
    const limit = policy.weeklyQuotas[kind] as number
    const createdAts = made.filter((request) => request.kind === kind).map((request) => request.createdAt)
    const verdict = quotaVerdict(limit, createdAts, now)
    weeklyQuotas[kind] = verdict.allowed
      ? { limit, remaining: limit - createdAts.filter((at) => at > now - QUOTA_WINDOW_MS).length, retryAt: null }
      : { limit, remaining: 0, retryAt: verdict.retryAt === null ? null : new Date(verdict.retryAt).toISOString() }
  }
  return { autoApprove: policy.autoApprove, weeklyQuotas }
}

/** Refuses a request beyond the member's weekly quota for its kind (administrators have none). */
async function assertWithinQuota(
  deps: Deps,
  userId: string,
  kind: RequestKind,
  limit: number | null,
  now: number,
): Promise<void> {
  if (limit === null) return
  const made = await deps.requestsRepo.listMadeSince(userId, now - QUOTA_WINDOW_MS)
  // Counted by the type of item each asks for: a song counts against music.
  const sameKind = made.filter((request) => request.kind === kind)
  const verdict = quotaVerdict(
    limit,
    sameKind.map((request) => request.createdAt),
    now,
  )
  if (!verdict.allowed) throw new RequestQuotaExceededError(kind, verdict.limit, verdict.retryAt)
}

export async function listRequests(
  deps: Deps,
  actor: RequestActor,
  input: {
    requestedByUserId?: string
    status?: RequestStatus
    group?: RequestListGroup
    page: number
    pageSize: number
  },
) {
  if (!actor.isAdmin && input.requestedByUserId && input.requestedByUserId !== actor.userId) {
    throw new RequestForbiddenError('You can only list your own requests.')
  }
  return deps.requestsRepo.list({
    ...input,
    requestedByUserId: actor.isAdmin ? input.requestedByUserId : actor.userId,
  })
}

export async function getRequest(deps: Deps, actor: RequestActor, id: string): Promise<RequestRecord> {
  const request = await deps.requestsRepo.get(id)
  if (!request || (!actor.isAdmin && request.requestedByUserId !== actor.userId)) {
    throw new ResourceNotFoundError('Request not found.')
  }
  return request
}

/**
 * A request was withdrawn, cancelled or let go on unfollowing (ADR 0025): the downloads that
 * fetched for it no longer fetch for its requester.
 */
export const requestWithdrawn = defineEvent<{ requestId: string }>('request.withdrawn')

/**
 * Withdraws the requests a subscription made that are open and not downloading, as its follower
 * unfollows it, and tells of each. Returns their ids.
 */
export async function withdrawRequestsOfSubscription(deps: Deps, subscriptionId: string, now = Date.now()) {
  const withdrawn = await deps.requestsRepo.withdrawForSubscription(subscriptionId, now)
  for (const requestId of withdrawn) await deps.events.publish(requestWithdrawn({ requestId }))
  return withdrawn
}

/** How many withdrawals one sweep tells of again. */
const RETELL_LIMIT = 50

/**
 * Tells again of withdrawn requests whose downloads still fetch for their requester: a
 * `request.withdrawn` whose subscriber failed and could not be kept for a retry is lost, and
 * the requester would keep the downloads. Run with the due-request check. Returns how many.
 */
export async function retellWithdrawals(deps: Deps): Promise<number> {
  const withdrawn = await deps.requestsRepo.listWithdrawnStillFetched(RETELL_LIMIT)
  for (const requestId of withdrawn) await deps.events.publish(requestWithdrawn({ requestId }))
  return withdrawn.length
}

/**
 * The requester withdraws a request that is not downloading: one waiting for approval, or an
 * approved one still waiting for a release. A downloading one is cancelled instead.
 */
export async function withdrawRequest(deps: Deps, actor: RequestActor, id: string): Promise<void> {
  const request = await getRequest(deps, actor, id)
  if (request.requestedByUserId !== actor.userId) throw new RequestForbiddenError('Only the requester can withdraw it.')
  if (!isWithdrawable(request)) {
    throw new RequestStateConflictError('Only a request that is not downloading can be withdrawn.')
  }
  if (!(await deps.requestsRepo.withdraw(id, actor.userId, Date.now(), ['pending', 'approved']))) {
    throw new RequestStateConflictError('Only a request that is not downloading can be withdrawn.')
  }
  await deps.events.publish(requestWithdrawn({ requestId: id }))
}

/**
 * Cancels a request that is downloading (G5): its download stops and the request is
 * withdrawn. The requester or an administrator may cancel.
 */
export async function cancelRequest(
  deps: Deps,
  actor: RequestActor,
  id: string,
  cancel: (ownerId: string, downloadId: string) => Promise<unknown>,
): Promise<void> {
  const request = await getRequest(deps, actor, id)
  if (request.status !== 'approved' || !request.download || !request.downloadOwnerId) {
    throw new RequestStateConflictError('Only a downloading request can be cancelled.')
  }
  if (!TERMINAL_DOWNLOAD.has(request.download.status)) await cancel(request.downloadOwnerId, request.download.id)
  if (!(await deps.requestsRepo.withdraw(id, request.requestedByUserId, Date.now(), ['approved']))) {
    throw new RequestStateConflictError('Only a downloading request can be cancelled.')
  }
  await deps.events.publish(requestWithdrawn({ requestId: id }))
}

const TERMINAL_DOWNLOAD = new Set(['completed', 'failed', 'canceled'])

function isWithdrawable(request: RequestRecord): boolean {
  if (request.status === 'pending') return true
  if (request.status !== 'approved') return false
  return !request.download || TERMINAL_DOWNLOAD.has(request.download.status)
}

/** Where a request stands, in one value (see REQUEST_STAGES). */
export function requestStage(request: RequestRecord): RequestStage {
  if (request.status === 'pending' || request.status === 'rejected') return request.status
  const download = request.download
  if (download && !TERMINAL_DOWNLOAD.has(download.status)) return 'downloading'
  if (request.status === 'completed') return 'completed'
  if (download?.status === 'failed') return 'failed'
  if (request.fulfilment) return request.fulfilment
  return 'searching'
}

export function approveRequest(deps: Deps, actor: RequestActor, id: string): Promise<RequestRecord> {
  return decide(deps, actor, id, { status: 'approved' })
}

export function rejectRequest(
  deps: Deps,
  actor: RequestActor,
  id: string,
  reason: string | null,
): Promise<RequestRecord> {
  return decide(deps, actor, id, { status: 'rejected', rejectionReason: reason })
}

/**
 * Checks that an administrator may fulfil this request with `release`. A season request
 * needs a release whose title names that season, alone or within a range of seasons.
 * Called before the download is created, which then fetches for the request.
 */
export async function assertRequestFulfillable(
  deps: Deps,
  actor: RequestActor,
  id: string,
  release: { mediaKey: string; title: string },
): Promise<RequestRecord> {
  if (!actor.isAdmin) throw new RequestForbiddenError('Only an administrator can fulfil a request.')
  const request = await deps.requestsRepo.get(id)
  if (!request) throw new ResourceNotFoundError('Request not found.')
  if (request.status !== 'approved') throw new RequestStateConflictError('Only an approved request can be fulfilled.')
  if (request.mediaKey !== release.mediaKey)
    throw new RequestStateConflictError('The download is for a different item.')
  if (request.seasonNumber !== null && !releaseCoversSeason(release.title, request.seasonNumber)) {
    throw new RequestSeasonMismatchError(
      `The request is for season ${request.seasonNumber}, but the release "${release.title}" does not name that season.`,
    )
  }
  return request
}

async function decide(
  deps: Deps,
  actor: RequestActor,
  id: string,
  patch: { status: 'approved' | 'rejected'; rejectionReason?: string | null },
): Promise<RequestRecord> {
  if (!actor.isAdmin) throw new RequestForbiddenError('Only an administrator can decide on a request.')
  const current = await deps.requestsRepo.get(id)
  if (!current) throw new ResourceNotFoundError('Request not found.')
  if (current.status === patch.status) return current
  if (current.status !== 'pending') throw new RequestStateConflictError('Only a pending request can be decided.')
  const updated = await deps.requestsRepo.transition(id, 'pending', patch, Date.now())
  if (!updated) throw new RequestStateConflictError('Only a pending request can be decided.')
  await notifyRequest(deps, updated.status === 'rejected' ? 'request-rejected' : 'request-approved', updated)
  return updated
}
