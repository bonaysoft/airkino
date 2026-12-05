import { QUOTA_WINDOW_MS, quotaVerdict } from '@server/domain/request-quota'
import { generateUuidV7 } from '@server/domain/uuidv7'
import { bookAuthorIdFromKey } from '@shared/book-address'
import { getMediaKeyLibraryKind, musicRequestTarget, parseTmdbMediaKey } from '@shared/media-key'
import { releaseCoversSeason } from '@shared/release-season'
import {
  type ArtistFollowScope,
  type AuthorFollowFormat,
  type BookFormat,
  type MusicRecordingDetails,
  type OwnRequestPolicy,
  REQUEST_KINDS,
  type RequestKind,
  type RequestStage,
  type RequestStatus,
} from '@shared/types'
import { getBookAuthor } from './book-authors'
import { getBook } from './books'
import type { Deps } from './deps'
import { resolveMusicTargets, resolveSourceTarget } from './media-sources'
import { getMusicArtistPage } from './music-artist'
import { notifyDownloadCompleted, notifyRequest } from './notifications'
import type { RequestDisplay, RequestListGroup, RequestRecord } from './ports'
import { ResourceConflictError, ResourceNotFoundError } from './resource-errors'
import { readTitleSummary, warmTitleSummaries } from './title-summaries'

/** Who is acting on requests: administrators decide, everyone else sees only their own. */
export interface RequestActor {
  userId: string
  isAdmin: boolean
}

export interface CreateRequestInput {
  mediaKey: string
  seasonNumber?: number
  /** A series season only: fetch its episodes as they air. An artist or an author is always followed. */
  follow?: boolean
  /** An artist or an author only: get what they bring out from now on (the default), or every one. */
  followScope?: ArtistFollowScope
  /** An author only: the formats each of their books is got in; an ebook by default. */
  followFormat?: AuthorFollowFormat
  /** A book only: an ebook (the default) or an audiobook. */
  bookFormat?: BookFormat
}

/** The item cannot be requested: unknown kind, or a series without a season (or a season on anything else). */
export class RequestItemInvalidError extends Error {}
/** The work already has a pending or approved request, whoever made it (ADR 0022). */
export class RequestAlreadyOpenError extends ResourceConflictError {}
/** The request is not in a state that allows this change. */
export class RequestStateConflictError extends ResourceConflictError {}
/** Only an administrator may do this. */
export class RequestForbiddenError extends Error {}
/** The administrator excluded this item (Indexing → Rules → Never get). */
export class RequestNeverGetError extends Error {}
/** The member has used up their weekly quota for this kind of request. */
export class RequestQuotaExceededError extends Error {
  constructor(
    readonly kind: RequestKind,
    readonly limit: number,
    readonly retryAt: number | null,
  ) {
    super(
      `You have used your ${limit} ${kind} request${limit === 1 ? '' : 's'} for this week.` +
        (retryAt ? ` You can make another from ${new Date(retryAt).toISOString()}.` : ''),
    )
  }
}

/** The release does not contain the season the request asks for. */
export class RequestSeasonMismatchError extends RequestStateConflictError {}

export function requestKind(mediaKey: string): RequestKind {
  // Following an author is a book request (BK6).
  if (bookAuthorIdFromKey(mediaKey)) return 'book'
  // A song or an artist to follow is a music request as well as an album (ADR 0016).
  const kind = musicRequestTarget(mediaKey) ? 'music' : getMediaKeyLibraryKind(mediaKey)
  // A web novel is followed and read on its platform, not got (ADR 0018).
  if (!kind || kind === 'novel') throw new RequestItemInvalidError('This item cannot be requested.')
  return kind
}

export async function createRequest(
  deps: Deps,
  actor: RequestActor,
  input: CreateRequestInput,
  language?: string,
  /** How the item is shown, when the caller already knows it; otherwise it is looked up. */
  known?: RequestDisplay,
): Promise<RequestRecord> {
  const kind = requestKind(input.mediaKey)
  if (kind === 'tv' && input.seasonNumber === undefined) {
    throw new RequestItemInvalidError('A series is requested one season at a time.')
  }
  if (kind !== 'tv' && input.seasonNumber !== undefined) {
    throw new RequestItemInvalidError('Only a series takes a season.')
  }
  const author = bookAuthorIdFromKey(input.mediaKey) !== null
  const artist = musicRequestTarget(input.mediaKey) === 'artist'
  const followed = artist || author
  if (kind !== 'tv' && !followed && input.follow) {
    throw new RequestItemInvalidError('Only a series season, an artist or an author can be followed.')
  }
  if (!followed && input.followScope) {
    throw new RequestItemInvalidError('Only an artist or an author takes a follow scope.')
  }
  if (!author && input.followFormat) throw new RequestItemInvalidError('Only an author takes a follow format.')
  if ((kind !== 'book' || author) && input.bookFormat) throw new RequestItemInvalidError('Only a book takes a format.')
  if (await deps.neverGetRepo?.has(input.mediaKey)) {
    throw new RequestNeverGetError('The administrator has excluded this title from being fetched.')
  }
  const now = Date.now()
  const policy = actor.isAdmin ? null : await deps.requestPoliciesRepo?.get(actor.userId)
  if (policy) await assertWithinQuota(deps, actor.userId, kind, policy.weeklyQuotas[kind], now)
  const display = known ?? (await describeItem(deps, kind, input.mediaKey, input.seasonNumber, actor.userId, language))
  const approved = actor.isAdmin || Boolean(policy?.autoApprove)
  const created = await deps.requestsRepo.create({
    id: generateUuidV7(),
    requestedByUserId: actor.userId,
    mediaKey: input.mediaKey,
    seasonNumber: input.seasonNumber ?? null,
    // An ebook request stores no format, as every book request before audiobooks did.
    bookFormat: input.bookFormat === 'audiobook' ? 'audiobook' : null,
    display,
    createdAt: now,
    status: approved ? 'approved' : 'pending',
    follow: followed || (input.follow ?? false),
    followScope: followed ? (input.followScope ?? 'new') : null,
    followFormat: author ? (input.followFormat ?? 'ebook') : null,
  })
  if (!created) throw new RequestAlreadyOpenError('This item has already been requested.')
  if (known) {
    const title = parseTmdbMediaKey(created.mediaKey)
    if (title) warmTitleSummaries(deps, [title], { userId: actor.userId, language })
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
  const policy = await deps.requestPoliciesRepo?.get(actor.userId)
  if (!policy) return { autoApprove: false, weeklyQuotas: {} }
  const limited = REQUEST_KINDS.filter((kind) => policy.weeklyQuotas[kind] !== null)
  const made = limited.length ? await deps.requestsRepo.listMadeSince(actor.userId, now - QUOTA_WINDOW_MS) : []
  const weeklyQuotas: OwnRequestPolicy['weeklyQuotas'] = {}
  for (const kind of limited) {
    const limit = policy.weeklyQuotas[kind] as number
    const createdAts = made
      .filter((request) => getMediaKeyLibraryKind(request.mediaKey) === kind)
      .map((request) => request.createdAt)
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
  const sameKind = made.filter((request) => getMediaKeyLibraryKind(request.mediaKey) === kind)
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
}

/** The requester turns following a season's new episodes on or off. */
export async function setRequestFollow(
  deps: Deps,
  actor: RequestActor,
  id: string,
  follow: boolean,
): Promise<RequestRecord> {
  const request = await getRequest(deps, actor, id)
  if (request.requestedByUserId !== actor.userId && !actor.isAdmin) {
    throw new RequestForbiddenError('Only the requester can change following.')
  }
  if (musicRequestTarget(request.mediaKey) === 'artist' || bookAuthorIdFromKey(request.mediaKey)) {
    // An artist or author request is the follow itself: stopping it withdraws the request.
    if (follow) return request
    if (!(await deps.requestsRepo.withdraw(id, request.requestedByUserId, Date.now(), ['pending', 'approved']))) {
      throw new RequestStateConflictError('They are no longer followed.')
    }
    return { ...request, follow: false }
  }
  if (requestKind(request.mediaKey) !== 'tv') throw new RequestItemInvalidError('Only a series season can be followed.')
  if (request.status === 'rejected')
    throw new RequestStateConflictError('A request that was not approved cannot be followed.')
  const now = Date.now()
  const updated = await deps.requestsRepo.setFollow(id, follow, now)
  if (!updated) throw new ResourceNotFoundError('Request not found.')
  if (follow && updated.status !== 'pending') {
    await deps.requestsRepo.setFulfilment(
      id,
      {
        fulfilment: updated.fulfilment,
        fulfilmentMessage: updated.fulfilmentMessage,
        fulfilmentDetail: updated.fulfilmentDetail,
        lastSearchedAt: updated.lastSearchedAt,
        nextSearchAt: now,
      },
      now,
    )
  }
  return (await deps.requestsRepo.get(id)) ?? updated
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

/**
 * A request is completed by the download that fulfils it, and its requester is told. A season
 * request is checked again at the next scheduled run, which completes it once the season has
 * ended and every episode is held (ADR 0022).
 */
export async function settleRequestForDownload(
  deps: Deps,
  download: { id: string; status: string; idempotencyKey: string } | null,
): Promise<void> {
  if (download?.status !== 'completed') return
  const now = Date.now()
  const completed = await deps.requestsRepo.completeForDownload(download.id, now)
  for (const request of await deps.requestsRepo.listByDownloads([download.id])) {
    if (request.status !== 'approved' || request.seasonNumber === null) continue
    await deps.requestsRepo.setFulfilment(
      request.id,
      {
        fulfilment: request.fulfilment,
        fulfilmentMessage: request.fulfilmentMessage,
        fulfilmentDetail: request.fulfilmentDetail,
        lastSearchedAt: request.lastSearchedAt,
        nextSearchAt: now,
        nextAirDate: request.nextAirDate,
      },
      now,
    )
  }
  await notifyDownloadCompleted(deps, download, completed)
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
  if (updated.status === 'rejected') await notifyRequest(deps, 'request-rejected', updated)
  return updated
}

async function describeItem(
  deps: Deps,
  kind: RequestKind,
  mediaKey: string,
  seasonNumber: number | undefined,
  userId: string,
  language: string | undefined,
): Promise<RequestDisplay> {
  if (kind === 'movie' || kind === 'tv') {
    const tmdb = parseTmdbMediaKey(mediaKey)
    if (!tmdb) throw new RequestItemInvalidError('This item cannot be requested.')
    const source = await resolveSourceTarget(deps, 'tmdb', { userId, language })
    const summary = await readTitleSummary(deps, source, tmdb, 'background')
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
  const authorId = bookAuthorIdFromKey(mediaKey)
  if (authorId) {
    const author = await getBookAuthor(deps, authorId, language)
    return { title: author.name, year: null, imageUrl: author.photoUrl }
  }
  if (kind === 'book') {
    const book = await getBook(deps, mediaKey)
    return {
      title: book.title,
      year: book.firstPublishYear ? String(book.firstPublishYear) : null,
      imageUrl: book.coverUrl,
    }
  }
  const targets = await resolveMusicTargets(deps)
  const target = musicRequestTarget(mediaKey)
  if (target === 'artist') {
    const artist = await getMusicArtistPage(deps, mediaKey)
    return { title: artist.name, year: null, imageUrl: artist.photoUrl }
  }
  if (target === 'song') return songDisplay(await deps.musicProvider.recording(targets, mediaKey))
  const album = await deps.musicProvider.details(targets, mediaKey)
  return {
    title: album.title,
    year: album.releaseYear,
    imageUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
  }
}

/** How a requested song is shown: its title and who sings it. */
export function songDisplay(song: MusicRecordingDetails): RequestDisplay {
  const by = song.artists.map((artist) => artist.name).join(', ')
  return { title: by ? `${song.title} · ${by}` : song.title, year: null, imageUrl: null }
}
