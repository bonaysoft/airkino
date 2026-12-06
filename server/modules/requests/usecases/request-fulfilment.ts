// Automatic fulfilment of requests (IA D1, G12 and G14). An approved request is handed to the
// kind of work it asks for, which searches the enabled indexers or the music sources and starts
// what the fulfilment rules choose for the requester. A request completes once the library holds
// what it asks for; a completed one may still look for more (an upgrade, a missing format).
// Nothing here branches on the kind of work: each kind's steps are in its requests face
// (`server/modules/requests/usecases/kinds`).

import type { Env } from '@server/env'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import type { SearchPlan } from '@server/modules/acquisition'
import {
  type DownloadRecord,
  DownloadStreamError,
  IndexerNotConfiguredError,
  IndexerSearchError,
  searchIndexersInPriority,
  startSongFromSources,
  startStreamingDownload,
} from '@server/modules/acquisition'
import { assertProFeature } from '@server/modules/platform'
import {
  DEFAULT_FULFILMENT_RULES,
  type FulfilmentRules,
  type FulfilmentTarget,
  pickRelease,
  RETRY_INTERVAL_MS,
  type RejectionSummary,
  releaseMagnet,
  summarizeRejections,
} from '@shared/fulfilment-rules'
import type { IndexerMediaKind, IndexerSearchItem } from '@shared/types/acquisition'
import type { FulfilmentMessage } from '@shared/types/requests'
import type { RequestRecord } from '../ports'
import type { Deps } from './deps'
import { type Found, type FulfilmentOutcome, type FulfilmentRun, kindOfRequest, type RequestView } from './kinds'
import { notifyRequest, notifyRequestCompleted, notifyRequestEpisode } from './notifications'
import { type RequestActor, RequestForbiddenError, RequestStateConflictError } from './requests'

export type { FulfilmentOutcome } from './kinds'

/** How many due requests one scheduled run searches; the rest wait for the next run. */
export const DUE_BATCH = 20
/** A download that could not start is tried again sooner than a missing release. */
const START_RETRY_MS = 3_600_000
const ACTIVE_DOWNLOAD = new Set(['queued', 'submitting', 'submitted', 'submissionUnknown', 'running'])

export interface RequestFulfilmentMessage {
  type: 'request_fulfilment'
  requestId: string
  traceparent?: string
}

// ─── Rules ──────────────────────────────────────────────────────────────────

/** The instance's rules, with defaults for anything never saved. */
export async function getFulfilmentRules(deps: Deps): Promise<FulfilmentRules> {
  const saved = await deps.siteSettings.get('fulfilment_rules')
  return {
    video: { ...DEFAULT_FULFILMENT_RULES.video, ...saved?.video },
    music: { ...DEFAULT_FULFILMENT_RULES.music, ...saved?.music },
    book: { ...DEFAULT_FULFILMENT_RULES.book, ...saved?.book },
  }
}

export async function saveFulfilmentRules(deps: Deps, rules: FulfilmentRules): Promise<FulfilmentRules> {
  // Upgrading automatically is Pro (ADR 0010): turning it on needs Pro; turning it off never does.
  if (rules.video.upgrade && !(await getFulfilmentRules(deps)).video.upgrade)
    await assertProFeature(deps, 'autoUpgrade')
  await deps.siteSettings.set('fulfilment_rules', rules, Date.now())
  return getFulfilmentRules(deps)
}

// ─── Searching ──────────────────────────────────────────────────────────────

/** Every release the indexers find for a request, for the administrator's manual pick. */
export async function searchRequestReleases(
  deps: Deps,
  actor: RequestActor,
  requestId: string,
): Promise<{ request: RequestRecord; target: FulfilmentTarget; releases: IndexerSearchItem[] }> {
  if (!actor.isAdmin) throw new RequestForbiddenError('Only an administrator can pick a release.')
  const request = await liveRequest(deps, requestId)
  const plans = await kindOfRequest(deps.mediaKinds.request, request).requestPlans(deps, request)
  const [first] = plans
  if (!first) throw new RequestStateConflictError('This request is fetched from the music sources, not as a release.')
  // `choose` never accepts, so every indexer is searched and every release comes back.
  const outcome = await searchIndexersInPriority(
    deps,
    first.mediaKind,
    plans.flatMap((plan) => plan.inputs),
    () => null,
  )
  return { request, target: first.target, releases: outcome.releases }
}

export interface RulesPreview {
  sample: { mediaKey: string; title: string; year: string | null; imageUrl: string | null } | null
  target: FulfilmentTarget | null
  releases: IndexerSearchItem[]
}

/**
 * What a rules preview is computed against (Indexing → Rules): the newest request of the
 * kind, or the well-known work the kind previews with (a film for video), and every release the
 * indexers find for it.
 */
export async function previewCandidates(deps: Deps, kind: IndexerMediaKind): Promise<RulesPreview> {
  const { acquisition, request } = deps.mediaKinds[kind]
  const { requestKind, mediaKey: fallbackKey } = request.preview
  const recent = await deps.requestsRepo.list({ page: 1, pageSize: 50 })
  const sample = recent.items.find((item) => item.kind === requestKind)
  const [plan] = sample
    ? await kindOfRequest(deps.mediaKinds.request, sample).requestPlans(deps, sample)
    : fallbackKey
      ? [await acquisition.searchPlan(deps, { mediaKey: fallbackKey, seasonNumber: null }, { bookFormat: 'ebook' })]
      : []
  const sampleKey = sample?.mediaKey ?? fallbackKey
  if (!plan || !sampleKey) return { sample: null, target: null, releases: [] }
  const outcome = await searchIndexersInPriority(deps, plan.mediaKind, plan.inputs, () => null)
  return {
    sample: { mediaKey: sampleKey, ...(sample?.display ?? plan.display) },
    target: plan.target,
    releases: outcome.releases,
  }
}

// ─── Fulfilling ─────────────────────────────────────────────────────────────

/** Asks for a request to be fulfilled in the background, or right away when there is no queue. */
export async function scheduleFulfilment(deps: Deps, env: Env, requestId: string): Promise<void> {
  if (deps.requestFulfilmentQueue) {
    await deps.requestFulfilmentQueue.enqueue({ requestId })
    return
  }
  await fulfilRequest(deps, env, requestId)
}

/**
 * Looks at what a request still needs. An approved request the library already holds is
 * completed; otherwise its kind fetches what it lacks. A completed one looks for more when its
 * kind says so.
 */
export async function fulfilRequest(
  deps: Deps,
  env: Env,
  requestId: string,
  now = Date.now(),
): Promise<FulfilmentOutcome> {
  const request = await deps.requestsRepo.get(requestId)
  if (!request || (request.status !== 'approved' && request.status !== 'completed')) return { kind: 'skipped' }
  const run = await createRun(deps, env, request, now)
  const kind = kindOfRequest(deps.mediaKinds.request, request)
  try {
    if (request.status === 'completed') return await kind.followUp(run)
    if (await run.completeIfHeld()) return { kind: 'skipped' }
    return await kind.fulfil(run)
  } catch (error) {
    const failure = failureOf(error)
    if (!failure) throw error
    return run.settle(failure, now + Math.min(run.interval, START_RETRY_MS))
  }
}

/** Searches every due request: waiting ones, followed seasons, upgrades and missing formats. */
export async function fulfilDueRequests(deps: Deps, env: Env, now = Date.now()): Promise<void> {
  for (const request of await deps.requestsRepo.listDue(now, DUE_BATCH)) {
    try {
      await fulfilRequest(deps, env, request.id, now)
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'request.fulfilment.failed',
          requestId: request.id,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      // Push the request back so one broken request cannot hold up the batch forever.
      await deps.requestsRepo.setFulfilment(
        request.id,
        {
          fulfilment: request.fulfilment ?? 'failed',
          fulfilmentMessage: request.fulfilmentMessage ?? 'start-failed',
          lastSearchedAt: now,
          nextSearchAt: now + START_RETRY_MS,
        },
        now,
      )
    }
  }
}

/**
 * A download that fetches for a request completed (`download.completed`): the request completes
 * when the library now holds what it asks for, and its requester is told; otherwise it is looked
 * at again at the next scheduled run (a season with episodes still to come, an album with songs
 * still missing). A completed request looks for more on its kind's schedule. The library filed the
 * download's files before it completed, by the order of `composition.ts`; a filing that is retried
 * completes the request when it lands (`completeRequestOfFiledFile`).
 *
 * Safe to run twice: only an approved request completes, so its requester is told once, and a
 * second episode notice joins the first in its waiting message.
 */
export async function settleRequestForDownload(
  deps: Deps,
  download: { requestId: string | null; releaseTitle: string | null },
): Promise<void> {
  if (!download.requestId) return
  const request = await deps.requestsRepo.get(download.requestId)
  if (!request) return
  const now = Date.now()
  const run = await createView(deps, request, now)
  if (request.status === 'approved') {
    if (await run.completeIfHeld()) return
    await run.note({
      fulfilment: request.fulfilment,
      fulfilmentMessage: request.fulfilmentMessage,
      fulfilmentDetail: request.fulfilmentDetail,
      lastSearchedAt: request.lastSearchedAt,
      nextSearchAt: now,
      nextAirDate: request.nextAirDate,
    })
    await notifyRequestEpisode(deps, request, download.releaseTitle)
    return
  }
  if (request.status === 'completed') {
    await run.note({
      fulfilment: null,
      fulfilmentMessage: null,
      lastSearchedAt: request.lastSearchedAt,
      nextSearchAt: await kindOfRequest(deps.mediaKinds.request, request).followUpAt(run),
    })
  }
}

/**
 * The library filed a file a download archived (`file.filed`). When the download already
 * completed, the filing was retried after it, so the request it fetches for completes now if the
 * library holds what it asks for; a filing before the download completed leaves the request to
 * `download.completed`. Safe to run twice: only an approved request completes, and once.
 */
export async function completeRequestOfFiledFile(deps: Deps, filed: { downloadId: string | null }): Promise<void> {
  if (!filed.downloadId) return
  const download = await deps.downloadsRepo.findById(filed.downloadId)
  if (download?.status !== 'completed' || !download.requestId) return
  const request = await deps.requestsRepo.get(download.requestId)
  if (request?.status !== 'approved') return
  const run = await createView(deps, request, Date.now())
  await run.completeIfHeld()
}

/** An administrator fulfils a request with a release they picked. */
export async function fulfilWithRelease(
  deps: Deps,
  env: Env,
  actor: RequestActor,
  requestId: string,
  release: { title: string; magnetUrl?: string | null; infoHash?: string | null; indexer?: string | null },
): Promise<RequestRecord> {
  if (!actor.isAdmin) throw new RequestForbiddenError('Only an administrator can pick a release.')
  const request = await liveRequest(deps, requestId)
  if (request.status !== 'approved') throw new RequestStateConflictError('Only an approved request can be fulfilled.')
  if (request.download && ACTIVE_DOWNLOAD.has(request.download.status)) {
    throw new RequestStateConflictError('The request is already downloading.')
  }
  const item: IndexerSearchItem = {
    id: release.infoHash ?? release.title,
    downloadTarget: null,
    title: release.title,
    fileName: null,
    indexer: release.indexer ?? 'Manual',
    size: null,
    seeders: null,
    leechers: null,
    files: null,
    protocol: 'torrent',
    publishDate: null,
    downloadUrl: null,
    magnetUrl: release.magnetUrl ?? null,
    infoUrl: null,
    infoHash: release.infoHash ?? null,
    categories: [],
    categoryIds: [],
    indexerFlags: [],
    imdbId: null,
    tmdbId: null,
    tvdbId: null,
  }
  if (!releaseMagnet(item)) throw new ResourceConflictError('The release has no magnet link.')
  const now = Date.now()
  const run = await createRun(deps, env, request, now)
  try {
    await startRelease(deps, run, { release: item, indexerId: null, target: null }, `manual:${now}`)
    await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
  } catch (error) {
    if (error instanceof DownloadStreamError) throw new ResourceConflictError(error.message, { cause: error })
    throw error
  }
  return liveRequest(deps, requestId)
}

/** The requester (or an administrator) asks for an immediate search of a waiting request. */
export async function retryFulfilment(
  deps: Deps,
  env: Env,
  actor: RequestActor,
  requestId: string,
): Promise<RequestRecord> {
  const request = await liveRequest(deps, requestId)
  if (!actor.isAdmin && request.requestedByUserId !== actor.userId)
    throw new ResourceNotFoundError('Request not found.')
  if (request.status !== 'approved') throw new RequestStateConflictError('Only an approved request can be retried.')
  if (request.download && ACTIVE_DOWNLOAD.has(request.download.status)) {
    throw new RequestStateConflictError('The request is already downloading.')
  }
  await deps.requestsRepo.setFulfilment(
    request.id,
    { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: request.lastSearchedAt, nextSearchAt: null },
    Date.now(),
  )
  await scheduleFulfilment(deps, env, request.id)
  return liveRequest(deps, requestId)
}

// ─── One run ────────────────────────────────────────────────────────────────

/** A request under the instance's rules, with the steps that look at it without fetching. */
async function createView(deps: Deps, request: RequestRecord, now: number): Promise<RequestView & { forget(): void }> {
  const rules = await getFulfilmentRules(deps)
  const kind = kindOfRequest(deps.mediaKinds.request, request)
  let downloads: DownloadRecord[] | null = null
  const view: RequestView = {
    deps,
    request,
    rules,
    now,
    interval: RETRY_INTERVAL_MS[rules.video.retryEvery],
    async downloads() {
      downloads ??= await deps.downloadsRepo.listForRequest(request.id)
      return downloads
    },
    note: (patch) => deps.requestsRepo.setFulfilment(request.id, patch, now),
    async completeIfHeld() {
      const [held] = await deps.libraryCatalog.holdsItems([request.itemId])
      const also = kind.alsoCompletedBy(request)
      if (!held && !(also.length > 0 && (await deps.libraryCatalog.holds(also)).some(Boolean))) return false
      const completed = await deps.requestsRepo.transition(request.id, 'approved', { status: 'completed' }, now)
      if (!completed) return false
      await deps.requestsRepo.setFulfilment(
        request.id,
        {
          fulfilment: null,
          fulfilmentMessage: null,
          lastSearchedAt: now,
          nextSearchAt: await kind.followUpAt({ ...view, request: completed }),
          nextAirDate: null,
        },
        now,
      )
      await notifyRequestCompleted(deps, completed)
      return true
    },
  }
  return {
    ...view,
    // A download this look started is among the request's downloads next time they are read.
    forget() {
      downloads = null
    },
  }
}

/** The steps every kind fetches a request by, over this request and these rules. */
async function createRun(deps: Deps, env: Env, request: RequestRecord, now: number): Promise<FulfilmentRun> {
  const view = await createView(deps, request, now)
  const { rules } = view
  const search = async (plan: SearchPlan, narrowed: FulfilmentRules = rules): Promise<Found> => ({
    plan,
    outcome: await searchIndexersInPriority(deps, plan.mediaKind, plan.inputs, (releases) =>
      pickRelease(narrowed, plan.target, releases),
    ),
  })
  const run: FulfilmentRun = {
    ...view,
    env,
    search,
    async find(plans) {
      let found: Found | null = null
      for (const plan of plans) {
        const next = await search(plan)
        // A later format is taken only when it has a release, or the indexers stopped answering.
        if (!found || next.outcome.choice || !next.outcome.answered) found = next
        if (next.outcome.choice || !next.outcome.answered) break
      }
      if (!found) throw new ResourceNotFoundError('Nothing to search for.')
      return found
    },
    async start(found, attempt) {
      const { choice } = found.outcome
      if (!choice) throw new ResourceConflictError('No release was found.')
      view.forget()
      return startRelease(
        deps,
        run,
        { release: choice.release, indexerId: found.outcome.indexerId, target: found.plan.target },
        attempt,
      )
    },
    async take(found) {
      const { outcome, plan } = found
      if (!outcome.choice) {
        const message: FulfilmentMessage = !outcome.answered
          ? 'indexers-unreachable'
          : plan.unreleased
            ? 'not-released'
            : 'no-release'
        const detail = message === 'no-release' ? summarizeRejections(rules, plan.target, outcome.releases) : null
        return run.settle({ kind: 'waiting', message }, now + run.interval, detail)
      }
      const download = await run.start(found, `${now}`)
      await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
      return { kind: 'started', downloadIds: [download.id] }
    },
    startSong: (song, idempotencyKey) => startSongFromSources(deps, env, request, song, idempotencyKey),
    settle: (outcome, nextSearchAt, detail = null) => settle(deps, request, now, outcome, nextSearchAt, detail),
  }
  return run
}

/** Starts a release's download for the requester, fetching for the request; it plays while it downloads. */
async function startRelease(
  deps: Deps,
  run: FulfilmentRun,
  pick: { release: IndexerSearchItem; indexerId: string | null; target: FulfilmentTarget | null },
  attempt: string,
): Promise<DownloadRecord> {
  const { env, request } = run
  const magnet = releaseMagnet(pick.release)
  if (!magnet) throw new ResourceConflictError('The release has no magnet link.')
  const category = kindOfRequest(deps.mediaKinds.request, request).downloadCategory(
    request,
    pick.release.title,
    pick.target,
  )
  return startStreamingDownload(
    deps,
    env,
    { userId: request.requestedByUserId, isAdmin: false },
    `request:${request.id}:${attempt}`,
    {
      magnet: magnet.uri,
      title: pick.release.title,
      mediaKey: request.mediaKey,
      requestId: request.id,
      forUserId: request.requestedByUserId,
      indexerId: pick.indexerId,
      ...(category ? { category } : {}),
    },
  )
}

async function settle(
  deps: Deps,
  request: RequestRecord,
  now: number,
  outcome: { kind: 'waiting' | 'failed'; message: FulfilmentMessage },
  nextSearchAt: number | null,
  detail: RejectionSummary | null = null,
): Promise<FulfilmentOutcome> {
  const before = request.fulfilmentMessage
  await deps.requestsRepo.setFulfilment(
    request.id,
    {
      fulfilment: outcome.kind,
      fulfilmentMessage: outcome.message,
      fulfilmentDetail: detail,
      lastSearchedAt: now,
      nextSearchAt,
    },
    now,
  )
  // The administrators hear once that a request needs a release picked by hand, not on every retry.
  if (needsHand(outcome) && before !== outcome.message) {
    await notifyRequest(deps, 'fulfilment-failed', request)
  }
  return outcome
}

/** Fulfilment that will not succeed on its own: no release passes the rules, or one cannot start. */
function needsHand(outcome: { kind: 'waiting' | 'failed'; message: FulfilmentMessage }): boolean {
  return outcome.kind === 'failed' || outcome.message === 'no-release'
}

function failureOf(error: unknown): { kind: 'failed'; message: FulfilmentMessage } | null {
  if (error instanceof IndexerNotConfiguredError) return { kind: 'failed', message: 'no-indexer' }
  if (error instanceof DownloadStreamError) {
    return { kind: 'failed', message: error.reason === 'agent-offline' ? 'no-downloader' : 'start-failed' }
  }
  if (error instanceof ResourceConflictError) {
    return { kind: 'failed', message: /storage/i.test(error.message) ? 'no-storage' : 'start-failed' }
  }
  if (error instanceof IndexerSearchError) return { kind: 'failed', message: 'indexers-unreachable' }
  return null
}

async function liveRequest(deps: Deps, requestId: string): Promise<RequestRecord> {
  const request = await deps.requestsRepo.get(requestId)
  if (!request) throw new ResourceNotFoundError('Request not found.')
  return request
}
