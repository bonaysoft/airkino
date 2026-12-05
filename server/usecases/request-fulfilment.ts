// Automatic fulfilment of requests (IA D1, G12 and G14). An approved request is searched on
// the enabled indexers in priority order, the fulfilment rules choose a release, and its
// download starts for the requester. A request with no acceptable release waits and is
// searched again on the rules' interval; a followed season fetches episodes as they air; a
// title in the library is upgraded up to the rules' ceiling when upgrades are on.

import { readEpisode } from '@server/domain/media-file'
import type { Env } from '@server/env'
import {
  audiobookFormat,
  DEFAULT_FULFILMENT_RULES,
  type FulfilmentRules,
  type FulfilmentTarget,
  isUpgrade,
  pickRelease,
  RETRY_INTERVAL_MS,
  type RejectionSummary,
  type ReleasePick,
  releaseMagnet,
  summarizeRejections,
  type VideoTier,
} from '@shared/fulfilment-rules'
import { buildTmdbMediaKey, musicRequestTarget, parseTmdbMediaKey } from '@shared/media-key'
import {
  BOOK_FORMATS,
  type BookFormat,
  type FulfilmentMessage,
  type IndexerMediaKind,
  type IndexerSearchItem,
} from '@shared/types'
import { getBook } from './books'
import type { Deps } from './deps'
import { DownloadStreamError, startStreamingDownload } from './download-streams'
import { assertProFeature, isPro } from './editions'
import { type FulfilmentSearchOutcome, searchIndexersInPriority } from './indexers'
import { resolveMusicTargets, resolveSourceTarget } from './media-sources'
import { fillingSongBySong, fulfilAlbumFromSources, fulfilSongRequest } from './music-fulfilment'
import { notifyRequest, notifyRequestCompleted } from './notifications'
import { IndexerNotConfiguredError, IndexerSearchError, type IndexerSearchInput, type RequestRecord } from './ports'
import { type RequestActor, RequestForbiddenError, RequestStateConflictError, requestKind } from './requests'
import { ResourceConflictError, ResourceNotFoundError } from './resource-errors'
import { videoSearchPlan } from './video-release-search'

/** How many due requests one scheduled run searches; the rest wait for the next run. */
export const DUE_BATCH = 20
/** How many newly aired episodes of one followed season start in one run. */
const EPISODES_PER_RUN = 4
/** A download that could not start is tried again sooner than a missing release. */
const START_RETRY_MS = 3_600_000
const ACTIVE_DOWNLOAD = new Set(['queued', 'submitting', 'submitted', 'submissionUnknown', 'running'])

export interface RequestFulfilmentMessage {
  type: 'request_fulfilment'
  requestId: string
  traceparent?: string
}

export type FulfilmentOutcome =
  | { kind: 'started'; downloadIds: string[] }
  | { kind: 'waiting'; message: FulfilmentMessage }
  | { kind: 'failed'; message: FulfilmentMessage }
  | { kind: 'skipped' }

// ─── Rules ──────────────────────────────────────────────────────────────────

/** The instance's rules, with defaults for anything never saved. */
export async function getFulfilmentRules(deps: Deps): Promise<FulfilmentRules> {
  const saved = await deps.fulfilmentRulesRepo?.get()
  return {
    video: { ...DEFAULT_FULFILMENT_RULES.video, ...saved?.video },
    music: { ...DEFAULT_FULFILMENT_RULES.music, ...saved?.music },
    book: { ...DEFAULT_FULFILMENT_RULES.book, ...saved?.book },
  }
}

export async function saveFulfilmentRules(deps: Deps, rules: FulfilmentRules): Promise<FulfilmentRules> {
  if (!deps.fulfilmentRulesRepo) throw new Error('Fulfilment rules are not configured.')
  // Upgrading automatically is Pro (ADR 0010): turning it on needs Pro; turning it off never does.
  if (rules.video.upgrade && !(await getFulfilmentRules(deps)).video.upgrade)
    await assertProFeature(deps, 'autoUpgrade')
  await deps.fulfilmentRulesRepo.put(rules, Date.now())
  return getFulfilmentRules(deps)
}

// ─── Searching ──────────────────────────────────────────────────────────────

interface SearchPlan {
  mediaKind: IndexerMediaKind
  target: FulfilmentTarget
  inputs: IndexerSearchInput[]
  /** The title is not out yet, so finding nothing is expected. */
  unreleased: boolean
  display: { title: string; year: string | null; imageUrl: string | null }
}

/** What to search for a request: a film or series as Stremio searches it (video-release-search), or the album or book. */
async function searchPlan(
  deps: Deps,
  request: Pick<RequestRecord, 'mediaKey' | 'seasonNumber'> & { bookFormat?: RequestRecord['bookFormat'] },
  episode?: { number: number; episodeCount: number | null },
  bookFormat: BookFormat = request.bookFormat ?? 'ebook',
): Promise<SearchPlan> {
  const kind = requestKind(request.mediaKey)
  if (kind === 'movie' || kind === 'tv') {
    const tmdb = parseTmdbMediaKey(request.mediaKey)
    if (!tmdb) throw new ResourceNotFoundError('Request item not found.')
    const plan = await videoSearchPlan(
      deps,
      { kind: tmdb.kind, tmdbId: tmdb.tmdbId },
      kind === 'tv'
        ? {
            seasonNumber: request.seasonNumber ?? 1,
            episodeNumber: episode?.number ?? null,
            episodeCount: episode?.episodeCount ?? null,
          }
        : {},
    )
    const { summary } = plan
    return {
      display: { title: summary.title, year: summary.releaseYear, imageUrl: summary.posterUrl },
      mediaKind: 'video',
      target: plan.target,
      inputs: plan.inputs,
      unreleased: Boolean(summary.releaseYear && Number(summary.releaseYear) > new Date().getUTCFullYear()),
    }
  }
  if (kind === 'music') {
    const album = await deps.musicProvider.details(await resolveMusicTargets(deps), request.mediaKey)
    const query = [album.artist, album.title].filter(Boolean).join(' ')
    return {
      display: { title: album.title, year: album.releaseYear, imageUrl: album.coverArt.frontThumbnailUrl ?? null },
      mediaKind: 'music',
      target: { kind: 'music' },
      inputs: [
        { query, searchType: 'audiosearch', categories: [3000, 3040] },
        { query, searchType: 'audiosearch' },
      ],
      unreleased: false,
    }
  }
  const book = await getBook(deps, request.mediaKey)
  const query = [book.title, book.authors[0]].filter(Boolean).join(' ')
  const display = {
    title: book.title,
    year: book.firstPublishYear ? String(book.firstPublishYear) : null,
    imageUrl: book.coverUrl,
  }
  if (bookFormat === 'audiobook') {
    // Audiobooks are filed under Audio/Audiobook (3030); some indexers only find them by name.
    return {
      display,
      mediaKind: 'book',
      target: { kind: 'book', bookFormat: 'audiobook' },
      inputs: [
        { query, searchType: 'search', categories: [3030] },
        { query: `${query} audiobook`, searchType: 'search' },
      ],
      unreleased: false,
    }
  }
  return {
    display,
    mediaKind: 'book',
    target: { kind: 'book', bookFormat: 'ebook' },
    inputs: [
      { query, searchType: 'booksearch', categories: [7000, 7020] },
      { query, searchType: 'booksearch' },
    ],
    unreleased: false,
  }
}

/** Every release the indexers find for a request, for the administrator's manual pick. */
export async function searchRequestReleases(
  deps: Deps,
  actor: RequestActor,
  requestId: string,
): Promise<{ request: RequestRecord; target: FulfilmentTarget; releases: IndexerSearchItem[] }> {
  if (!actor.isAdmin) throw new RequestForbiddenError('Only an administrator can pick a release.')
  const request = await liveRequest(deps, requestId)
  const plan = await searchPlan(deps, request)
  // A book asked for whole is offered in either format.
  const inputs = wholeBook(request)
    ? [...plan.inputs, ...(await searchPlan(deps, request, undefined, 'audiobook')).inputs]
    : plan.inputs
  // `choose` never accepts, so every indexer is searched and every release comes back.
  const outcome = await searchIndexersInPriority(deps, plan.mediaKind, inputs, () => null)
  return { request, target: plan.target, releases: outcome.releases }
}

/** The film the video preview uses until the instance has a film request of its own. */
export const VIDEO_PREVIEW_SAMPLE = buildTmdbMediaKey('movie', 467244)

export interface RulesPreview {
  sample: { mediaKey: string; title: string; year: string | null; imageUrl: string | null } | null
  target: FulfilmentTarget | null
  releases: IndexerSearchItem[]
}

/**
 * What a rules preview is computed against (Indexing → Rules): the newest request of the
 * kind, or a well-known film for video, and every release the indexers find for it.
 */
export async function previewCandidates(deps: Deps, kind: IndexerMediaKind): Promise<RulesPreview> {
  const recent = await deps.requestsRepo.list({ page: 1, pageSize: 50 })
  const sample = recent.items.find((item) => {
    const itemKind = requestKind(item.mediaKey)
    return kind === 'video' ? itemKind === 'movie' : itemKind === kind
  })
  const mediaKey = sample?.mediaKey ?? (kind === 'video' ? VIDEO_PREVIEW_SAMPLE : null)
  if (!mediaKey) return { sample: null, target: null, releases: [] }
  const plan = await searchPlan(deps, { mediaKey, seasonNumber: null })
  const outcome = await searchIndexersInPriority(deps, plan.mediaKind, plan.inputs, () => null)
  return {
    sample: { mediaKey, ...(sample?.display ?? plan.display) },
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
 * Searches for and starts what an approved request still needs. A request whose download is
 * running is left alone; a season fetches its missing aired episodes until it has ended (ADR 0022);
 * a completed title is upgraded when the rules allow.
 */
export async function fulfilRequest(
  deps: Deps,
  env: Env,
  requestId: string,
  now = Date.now(),
): Promise<FulfilmentOutcome> {
  const request = await deps.requestsRepo.get(requestId)
  if (!request || (request.status !== 'approved' && request.status !== 'completed')) return { kind: 'skipped' }
  const rules = await getFulfilmentRules(deps)
  const interval = RETRY_INTERVAL_MS[rules.video.retryEvery]
  try {
    if (request.status === 'approved' && request.seasonNumber !== null && requestKind(request.mediaKey) === 'tv') {
      return await fulfilSeason(deps, env, request, rules, now)
    }
    const music = musicRequestTarget(request.mediaKey)
    if (music && request.status === 'completed') return { kind: 'skipped' }
    if (request.status === 'completed' && wholeBook(request)) {
      return await fetchMissingFormat(deps, env, request, now, interval)
    }
    if (request.status === 'completed') {
      // Upgrades run only on Pro, even when they were turned on before the licence ended.
      if (!(await isPro(deps))) return { kind: 'skipped' }
      return await upgradeRequest(deps, env, request, rules, now)
    }
    if (request.download && ACTIVE_DOWNLOAD.has(request.download.status)) return { kind: 'skipped' }
    // A song comes from the music connectors, and an album that is coming song by song keeps doing so (ADR 0016).
    if (music === 'song') return await fulfilSongRequest(deps, env, request, now, interval)
    if (music === 'album' && (await fillingSongBySong(deps, request))) {
      return await fulfilAlbumFromSources(deps, env, request, now, interval)
    }
    let plan = await searchPlan(deps, request)
    let outcome: FulfilmentSearchOutcome<NonNullable<ReturnType<typeof pickRelease>>>
    try {
      outcome = await searchIndexersInPriority(deps, plan.mediaKind, plan.inputs, (releases) =>
        pickRelease(rules, plan.target, releases),
      )
      // A book asked for whole is got in whichever format is found first: the ebook, else the audiobook.
      if (!outcome.choice && outcome.answered && wholeBook(request)) {
        const audiobook = await searchPlan(deps, request, undefined, 'audiobook')
        const found = await searchIndexersInPriority(deps, audiobook.mediaKind, audiobook.inputs, (releases) =>
          pickRelease(rules, audiobook.target, releases),
        )
        if (found.choice || !found.answered) {
          plan = audiobook
          outcome = found
        }
      }
    } catch (error) {
      // An instance with no music indexer gets its albums from the music connectors alone.
      if (music === 'album' && error instanceof IndexerNotConfiguredError) {
        return await fulfilAlbumFromSources(deps, env, request, now, interval)
      }
      throw error
    }
    // Only when the indexers answered and none has the album are its songs fetched from the
    // music connectors: an indexer that is down may have it once it is back.
    if (!outcome.choice && outcome.answered && music === 'album') {
      // No indexer has the album: its songs are fetched from the music connectors instead.
      const fromSources = await fulfilAlbumFromSources(deps, env, request, now, interval)
      if (fromSources.kind !== 'waiting') return fromSources
    }
    if (!outcome.choice) {
      const message: FulfilmentMessage = !outcome.answered
        ? 'indexers-unreachable'
        : plan.unreleased
          ? 'not-released'
          : 'no-release'
      const detail = message === 'no-release' ? summarizeRejections(rules, plan.target, outcome.releases) : null
      return settle(deps, request, now, { kind: 'waiting', message }, now + interval, detail)
    }
    const download = await startDownload(deps, env, request, outcome.choice, `${now}`, plan.target.bookFormat)
    await deps.requestsRepo.attachDownload(request.id, download.id, now, {
      title: outcome.choice.release.title,
      indexerId: outcome.indexerId,
      grade: outcome.choice.grade,
      nextSearchAt: null,
    })
    return { kind: 'started', downloadIds: [download.id] }
  } catch (error) {
    const failure = failureOf(error)
    if (!failure) throw error
    return settle(deps, request, now, failure, now + Math.min(interval, START_RETRY_MS))
  }
}

/** Searches every due request: waiting ones, followed seasons and upgrades. */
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
  try {
    const download = await startDownload(
      deps,
      env,
      request,
      { release: item, grade: '', browserPlayable: false },
      `manual:${now}`,
    )
    await deps.requestsRepo.attachDownload(request.id, download.id, now, {
      title: item.title,
      indexerId: null,
      grade: null,
      nextSearchAt:
        request.seasonNumber !== null
          ? now + RETRY_INTERVAL_MS[(await getFulfilmentRules(deps)).video.retryEvery]
          : null,
    })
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

// ─── Following and upgrades ─────────────────────────────────────────────────

/**
 * A season request (ADR 0022): a finished season with nothing held is fetched as one pack when
 * the rules find one, otherwise its aired episodes one by one, newly aired ones as they appear.
 * It completes once the season has ended and every episode is held.
 */
async function fulfilSeason(
  deps: Deps,
  env: Env,
  request: RequestRecord,
  rules: FulfilmentRules,
  now: number,
): Promise<FulfilmentOutcome> {
  const interval = RETRY_INTERVAL_MS[rules.video.retryEvery]
  const tmdb = parseTmdbMediaKey(request.mediaKey)
  if (!tmdb) return { kind: 'skipped' }
  const seasonNumber = request.seasonNumber ?? 1
  const season = await deps.mediaProvider.season(await resolveSourceTarget(deps, 'tmdb'), tmdb.tmdbId, seasonNumber)
  const today = new Date(now).toISOString().slice(0, 10)
  const aired = season.episodes.filter((episode) => episode.airDate && episode.airDate <= today)
  const nextAirDate =
    season.episodes
      .map((episode) => episode.airDate)
      .filter((date): date is string => Boolean(date && date > today))
      .sort()[0] ?? null
  const held = new Set(
    (await deps.mediaFilesRepo.listByTitles('series', [tmdb.tmdbId], seasonNumber)).flatMap((file) =>
      file.episodeNumber === null ? [] : [file.episodeNumber],
    ),
  )
  const downloads = await deps.downloadsRepo.listByIdempotencyPrefix(
    request.requestedByUserId,
    `request:${request.id}:`,
  )
  const inFlight = downloads.filter((download) => ACTIVE_DOWNLOAD.has(download.status))
  if (inFlight.some((download) => !readEpisode(download.spec.title ?? ''))) {
    // A season pack is downloading; it brings every episode.
    await deps.requestsRepo.setFulfilment(
      request.id,
      { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: now + interval, nextAirDate },
      now,
    )
    return { kind: 'skipped' }
  }
  const coming = new Set(inFlight.flatMap((download) => readEpisode(download.spec.title ?? '')?.episodeNumber ?? []))
  const missing = aired.filter((episode) => !held.has(episode.episodeNumber) && !coming.has(episode.episodeNumber))
  const ended = season.episodes.length > 0 && aired.length === season.episodes.length
  if (ended && missing.length === 0 && inFlight.length === 0) return completeSeason(deps, request, rules, now)
  if (missing.length === 0) {
    const nothingYet = aired.length === 0 && !request.downloadId
    await deps.requestsRepo.setFulfilment(
      request.id,
      {
        fulfilment: nothingYet ? 'waiting' : null,
        fulfilmentMessage: nothingYet ? 'not-aired' : null,
        lastSearchedAt: now,
        nextSearchAt: now + interval,
        nextAirDate,
      },
      now,
    )
    return nothingYet ? { kind: 'waiting', message: 'not-aired' } : { kind: 'skipped' }
  }

  const started: string[] = []
  // A finished season with nothing held is fetched as one pack when the rules find one.
  if (missing.length === season.episodes.length && !nextAirDate) {
    const plan = await searchPlan(deps, request)
    const outcome = await searchIndexersInPriority(deps, 'video', plan.inputs, (releases) =>
      pickRelease(rules, plan.target, releases),
    )
    if (outcome.choice) {
      const download = await startDownload(deps, env, request, outcome.choice, `${now}:pack`)
      await deps.requestsRepo.attachDownload(request.id, download.id, now, {
        title: outcome.choice.release.title,
        indexerId: outcome.indexerId,
        grade: outcome.choice.grade,
        nextSearchAt: now + interval,
      })
      return { kind: 'started', downloadIds: [download.id] }
    }
  }
  for (const episode of missing.slice(0, EPISODES_PER_RUN)) {
    const plan = await searchPlan(deps, request, {
      number: episode.episodeNumber,
      episodeCount: season.episodes.length,
    })
    const outcome = await searchIndexersInPriority(deps, 'video', plan.inputs, (releases) =>
      pickRelease(rules, plan.target, releases),
    )
    if (!outcome.choice) continue
    const download = await startDownload(deps, env, request, outcome.choice, `${now}:e${episode.episodeNumber}`)
    started.push(download.id)
    await deps.requestsRepo.attachDownload(request.id, download.id, now, {
      title: outcome.choice.release.title,
      indexerId: outcome.indexerId,
      grade: outcome.choice.grade,
      nextSearchAt: now + interval,
    })
  }
  if (started.length > 0) {
    await deps.requestsRepo.setFulfilment(
      request.id,
      { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: now + interval, nextAirDate },
      now,
    )
    return { kind: 'started', downloadIds: started }
  }
  await deps.requestsRepo.setFulfilment(
    request.id,
    {
      fulfilment: request.downloadId ? null : 'waiting',
      fulfilmentMessage: request.downloadId ? null : 'no-release',
      lastSearchedAt: now,
      nextSearchAt: now + interval,
      nextAirDate,
    },
    now,
  )
  return request.downloadId ? { kind: 'skipped' } : { kind: 'waiting', message: 'no-release' }
}

/** The season has ended and the library holds every episode: the request is complete. */
async function completeSeason(
  deps: Deps,
  request: RequestRecord,
  rules: FulfilmentRules,
  now: number,
): Promise<FulfilmentOutcome> {
  const completed = await deps.requestsRepo.transition(request.id, 'approved', { status: 'completed' }, now)
  const upgrade =
    rules.video.upgrade &&
    isUpgrade(rules.video, (request.release?.grade ?? null) as VideoTier | null, rules.video.upgradeCeiling)
  await deps.requestsRepo.setFulfilment(
    request.id,
    {
      fulfilment: null,
      fulfilmentMessage: null,
      lastSearchedAt: now,
      nextSearchAt: upgrade ? now + RETRY_INTERVAL_MS[rules.video.retryEvery] : null,
      nextAirDate: null,
    },
    now,
  )
  if (completed) await notifyRequestCompleted(deps, completed)
  return { kind: 'skipped' }
}

async function upgradeRequest(
  deps: Deps,
  env: Env,
  request: RequestRecord,
  rules: FulfilmentRules,
  now: number,
): Promise<FulfilmentOutcome> {
  const interval = RETRY_INTERVAL_MS[rules.video.retryEvery]
  const current = (request.release?.grade ?? null) as VideoTier | null
  const kind = requestKind(request.mediaKey)
  if ((kind !== 'movie' && kind !== 'tv') || !isUpgrade(rules.video, current, rules.video.upgradeCeiling)) {
    await deps.requestsRepo.setFulfilment(
      request.id,
      { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null },
      now,
    )
    return { kind: 'skipped' }
  }
  const plan = await searchPlan(deps, request)
  const upgradeRules: FulfilmentRules = { ...rules, video: { ...rules.video, tiers: upgradeTiers(rules, current) } }
  const outcome = await searchIndexersInPriority(deps, 'video', plan.inputs, (releases) =>
    pickRelease(upgradeRules, plan.target, releases),
  )
  if (!outcome.choice || !isUpgrade(rules.video, current, outcome.choice.grade)) {
    await deps.requestsRepo.setFulfilment(
      request.id,
      { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: now + interval },
      now,
    )
    return { kind: 'skipped' }
  }
  const download = await startDownload(deps, env, request, outcome.choice, `${now}:upgrade`)
  await deps.requestsRepo.attachDownload(request.id, download.id, now, {
    title: outcome.choice.release.title,
    indexerId: outcome.indexerId,
    grade: outcome.choice.grade,
    nextSearchAt: null,
  })
  return { kind: 'started', downloadIds: [download.id] }
}

/** The tiers above `current`, up to the ceiling, best first. */
function upgradeTiers(rules: FulfilmentRules, current: VideoTier | null): FulfilmentRules['video']['tiers'] {
  const order = ['2160p-hdr', '2160p', '1080p', '720p'] as const
  const ceiling = order.indexOf(rules.video.upgradeCeiling)
  const have = current ? order.indexOf(current) : order.length
  const tiers = order.slice(ceiling, have) as VideoTier[]
  return (tiers.length > 0 ? tiers : [rules.video.upgradeCeiling]) as FulfilmentRules['video']['tiers']
}

/**
 * After a request's download completes: a completed request is searched again for an upgrade
 * when the rules allow one, on the rules' interval.
 */
export async function scheduleUpgradeSearch(deps: Deps, downloadId: string): Promise<void> {
  const rules = await getFulfilmentRules(deps)
  for (const request of await deps.requestsRepo.listByDownloads([downloadId])) {
    if (request.status !== 'completed') continue
    if (wholeBook(request)) {
      // A book asked for whole looks for the format it still lacks, on the rules' interval.
      if ((await missingFormats(deps, request.mediaKey)).length === 0) continue
      const now = Date.now()
      await deps.requestsRepo.setFulfilment(
        request.id,
        {
          fulfilment: null,
          fulfilmentMessage: null,
          lastSearchedAt: request.lastSearchedAt,
          nextSearchAt: now + RETRY_INTERVAL_MS[rules.video.retryEvery],
        },
        now,
      )
      continue
    }
    if (!rules.video.upgrade) continue
    const kind = requestKind(request.mediaKey)
    if (kind !== 'movie' && kind !== 'tv') continue
    if (!isUpgrade(rules.video, (request.release?.grade ?? null) as VideoTier | null, rules.video.upgradeCeiling))
      continue
    const now = Date.now()
    await deps.requestsRepo.setFulfilment(
      request.id,
      {
        fulfilment: null,
        fulfilmentMessage: null,
        lastSearchedAt: request.lastSearchedAt,
        nextSearchAt: now + RETRY_INTERVAL_MS[rules.video.retryEvery],
      },
      now,
    )
  }
}

// ─── Books asked for whole ──────────────────────────────────────────────────

/** How long after a book arrives its missing format is still looked for. */
export const MISSING_FORMAT_SEARCH_MS = 30 * 24 * 60 * 60 * 1000

/** A book request that names no format, which gets the book in every format a release is found in. */
function wholeBook(request: Pick<RequestRecord, 'mediaKey' | 'bookFormat'>): boolean {
  return request.bookFormat === null && requestKind(request.mediaKey) === 'book'
}

async function missingFormats(deps: Deps, mediaKey: string): Promise<BookFormat[]> {
  const held = new Set((await deps.bookLibraryRepo.listFiles(mediaKey)).map((file) => file.format))
  return BOOK_FORMATS.filter((format) => !held.has(format))
}

/**
 * A completed book asked for whole looks for the format the library still lacks, until
 * MISSING_FORMAT_SEARCH_MS after it arrived; then it stops, as a book that was never released in
 * that format would never be found.
 */
async function fetchMissingFormat(
  deps: Deps,
  env: Env,
  request: RequestRecord,
  now: number,
  interval: number,
): Promise<FulfilmentOutcome> {
  const stop = () =>
    deps.requestsRepo.setFulfilment(
      request.id,
      { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null },
      now,
    )
  const [format] = await missingFormats(deps, request.mediaKey)
  const arrived = request.downloadId
    ? (await deps.downloadsRepo.get(request.downloadOwnerId ?? request.requestedByUserId, request.downloadId))
        ?.completedAt
    : null
  if (!format || !arrived || now - Date.parse(arrived) > MISSING_FORMAT_SEARCH_MS) {
    await stop()
    return { kind: 'skipped' }
  }
  const rules = await getFulfilmentRules(deps)
  const plan = await searchPlan(deps, request, undefined, format)
  const outcome = await searchIndexersInPriority(deps, plan.mediaKind, plan.inputs, (releases) =>
    pickRelease(rules, plan.target, releases),
  )
  if (!outcome.choice) {
    await deps.requestsRepo.setFulfilment(
      request.id,
      { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: now + interval },
      now,
    )
    return { kind: 'skipped' }
  }
  const download = await startDownload(deps, env, request, outcome.choice, `${now}:${format}`, format)
  await deps.requestsRepo.attachDownload(request.id, download.id, now, {
    title: outcome.choice.release.title,
    indexerId: outcome.indexerId,
    grade: outcome.choice.grade,
    nextSearchAt: null,
  })
  return { kind: 'started', downloadIds: [download.id] }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Starts the chosen release's download for the requester; it plays while it downloads. */
async function startDownload(
  deps: Deps,
  env: Env,
  request: RequestRecord,
  choice: ReleasePick,
  attempt: string,
  format: BookFormat | null = null,
) {
  const magnet = releaseMagnet(choice.release)
  if (!magnet) throw new ResourceConflictError('The release has no magnet link.')
  // The category files a book's download as the format it is: the one searched for, or for a release
  // picked by hand on a book asked for whole, the one its title names.
  const bookFormat =
    format ??
    request.bookFormat ??
    (requestKind(request.mediaKey) === 'book' ? (audiobookFormat(choice.release.title) ? 'audiobook' : 'ebook') : null)
  return startStreamingDownload(
    deps,
    env,
    { userId: request.requestedByUserId, isAdmin: false },
    `request:${request.id}:${attempt}`,
    {
      magnet: magnet.uri,
      title: choice.release.title,
      mediaKey: request.mediaKey,
      ...(bookFormat ? { category: `airkino:${bookFormat}` } : {}),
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
