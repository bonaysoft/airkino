import { generateUuidV7 } from '@server/domain/uuidv7'
import { getMediaKeyLibraryKind, parseTmdbMediaKey } from '@shared/media-key'
import { releaseCoversSeason } from '@shared/release-season'
import type { RequestKind, RequestStatus } from '@shared/types'
import type { Deps } from './deps'
import { resolveMusicTargets, resolveSourceTarget } from './media-sources'
import type { RequestDisplay, RequestRecord } from './ports'
import { ResourceConflictError, ResourceNotFoundError } from './resource-errors'

/** Who is acting on requests: administrators decide, everyone else sees only their own. */
export interface RequestActor {
  userId: string
  isAdmin: boolean
}

export interface CreateRequestInput {
  mediaKey: string
  seasonNumber?: number
}

/** The item cannot be requested: unknown kind, or a series without a season (or a season on anything else). */
export class RequestItemInvalidError extends Error {}
/** The requester already has a pending or approved request for this item. */
export class RequestAlreadyOpenError extends ResourceConflictError {}
/** The request is not in a state that allows this change. */
export class RequestStateConflictError extends ResourceConflictError {}
/** Only an administrator may do this. */
export class RequestForbiddenError extends Error {}

/** The release does not contain the season the request asks for. */
export class RequestSeasonMismatchError extends RequestStateConflictError {}

export function requestKind(mediaKey: string): RequestKind {
  const kind = getMediaKeyLibraryKind(mediaKey)
  if (!kind) throw new RequestItemInvalidError('This item cannot be requested.')
  return kind
}

export async function createRequest(
  deps: Deps,
  actor: RequestActor,
  input: CreateRequestInput,
  language?: string,
): Promise<RequestRecord> {
  const kind = requestKind(input.mediaKey)
  if (kind === 'tv' && input.seasonNumber === undefined) {
    throw new RequestItemInvalidError('A series is requested one season at a time.')
  }
  if (kind !== 'tv' && input.seasonNumber !== undefined) {
    throw new RequestItemInvalidError('Only a series takes a season.')
  }
  const display = await describeItem(deps, kind, input.mediaKey, input.seasonNumber, language)
  const created = await deps.requestsRepo.create({
    id: generateUuidV7(),
    requestedByUserId: actor.userId,
    mediaKey: input.mediaKey,
    seasonNumber: input.seasonNumber ?? null,
    display,
    createdAt: Date.now(),
  })
  if (!created) throw new RequestAlreadyOpenError('You already have an open request for this item.')
  return created
}

export async function listRequests(
  deps: Deps,
  actor: RequestActor,
  input: { requestedByUserId?: string; status?: RequestStatus; page: number; pageSize: number },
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

export async function withdrawRequest(deps: Deps, actor: RequestActor, id: string): Promise<void> {
  const request = await getRequest(deps, actor, id)
  if (request.requestedByUserId !== actor.userId) throw new RequestForbiddenError('Only the requester can withdraw it.')
  if (request.status !== 'pending') throw new RequestStateConflictError('Only a pending request can be withdrawn.')
  if (!(await deps.requestsRepo.withdraw(id, actor.userId, Date.now()))) {
    throw new RequestStateConflictError('Only a pending request can be withdrawn.')
  }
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
 * Called before the download is created; `attachRequestDownload` links them afterwards.
 */
export async function assertRequestFulfillable(
  deps: Deps,
  actor: RequestActor,
  id: string,
  release: { mediaKey: string; title: string },
): Promise<void> {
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
}

export async function attachRequestDownload(deps: Deps, id: string, downloadId: string): Promise<void> {
  if (!(await deps.requestsRepo.attachDownload(id, downloadId, Date.now()))) {
    throw new RequestStateConflictError('Only an approved request can be fulfilled.')
  }
}

/** A request is completed by the download that fulfils it. */
export async function settleRequestForDownload(
  deps: Deps,
  download: { id: string; status: string } | null,
): Promise<void> {
  if (download?.status !== 'completed') return
  await deps.requestsRepo.completeForDownload(download.id, Date.now())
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
  return updated
}

async function describeItem(
  deps: Deps,
  kind: RequestKind,
  mediaKey: string,
  seasonNumber: number | undefined,
  language: string | undefined,
): Promise<RequestDisplay> {
  if (kind === 'movie' || kind === 'tv') {
    const tmdb = parseTmdbMediaKey(mediaKey)
    if (!tmdb) throw new RequestItemInvalidError('This item cannot be requested.')
    const source = await resolveSourceTarget(deps, 'tmdb', language)
    const summary = await deps.mediaProvider.summary(source, tmdb.kind, tmdb.tmdbId)
    if (seasonNumber === undefined) {
      return { title: summary.title, year: summary.releaseYear, imageUrl: summary.posterUrl }
    }
    const season = await deps.mediaProvider.season(source, tmdb.tmdbId, seasonNumber)
    return {
      title: summary.title,
      year: season.airDate?.slice(0, 4) || summary.releaseYear,
      imageUrl: season.posterUrl ?? summary.posterUrl,
    }
  }
  if (kind === 'book') {
    const book = await deps.bookProvider.details(mediaKey)
    return {
      title: book.title,
      year: book.firstPublishYear ? String(book.firstPublishYear) : null,
      imageUrl: book.coverUrl,
    }
  }
  const album = await deps.musicProvider.details(await resolveMusicTargets(deps), mediaKey)
  return {
    title: album.title,
    year: album.releaseYear,
    imageUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
  }
}
