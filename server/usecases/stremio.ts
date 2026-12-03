// The built-in Stremio addon (ADR 0004). Stremio asks for the streams of a film
// or an episode by its IMDb id. What the media index holds is offered as cached
// and plays from its storage; otherwise the enabled indexers are searched and
// the best releases are offered to stream while they download on an Airkino
// downloader. Such a download is archived and indexed when it finishes, so the
// next request finds it cached.

import { mayOpenDownload, type Viewer } from '@server/domain/availability'
import {
  parseStremioId,
  pickStreamFile,
  qualityLabel,
  releaseFitsTitle,
  releaseQuery,
  type StremioTitleId,
  type TorrentFileEntry,
} from '@server/domain/stremio'
import type { Env } from '@server/env'
import {
  deriveStremioToken,
  issueStremioTicket,
  type LiveTicket,
  type PlayTicket,
} from '@server/security/stremio-ticket'
import { type FulfilmentRules, type FulfilmentTarget, rankReleases, releaseMagnet } from '@shared/fulfilment-rules'
import { buildTmdbMediaKey } from '@shared/media-key'
import { analyzeIndexerRelease } from '@shared/release-analysis'
import { seasonSearchToken } from '@shared/release-season'
import type { IndexerSearchItem } from '@shared/types'
import type { Deps } from './deps'
import {
  type DownloadStream,
  DownloadStreamError,
  listStreamableFiles,
  openArchivedFile,
  openDownloadStream,
  type StreamTiming,
  startStreamingDownload,
} from './download-streams'
import { hashSecret } from './identity'
import { searchIndexersInPriority } from './indexers'
import { resolveSourceTarget } from './media-sources'
import type { DownloadRecord, DownloadStatus, IndexerSearchInput } from './ports'
import { getFulfilmentRules } from './request-fulfilment'

/** How many releases a title offers to stream while downloading. */
export const LIVE_CANDIDATE_LIMIT = 5
const FILES_WAIT_MS = 60_000
const FILES_POLL_MS = 1_000

const STREAM_KEY_PREFIX = 'stremio:'
const ACTIVE_STATUSES: readonly DownloadStatus[] = ['submitting', 'submitted', 'running']
const USABLE_STATUSES: readonly DownloadStatus[] = [...ACTIVE_STATUSES, 'completed']
const QUOTA_EXCEEDED_ERROR = 'quota_exceeded'
/** How long a quota-aborted stream blocks automatic player retries from spawning another download. */
const QUOTA_ABORT_COOLDOWN_MS = 5 * 60_000

export class LiveStreamLimitError extends Error {
  constructor(readonly limit: number) {
    super(
      `You already have ${limit} streams downloading, the most at once. Wait for one to finish, or cancel one in Downloads.`,
    )
    this.name = 'LiveStreamLimitError'
  }
}

export class StremioFileNotFoundError extends Error {
  constructor() {
    super('The release has no video file for this title.')
    this.name = 'StremioFileNotFoundError'
  }
}

// ─── The user's addon token ─────────────────────────────────────────────────

/** The user's addon token, created on first use. */
export async function getStremioToken(deps: Deps, secret: string, userId: string): Promise<string> {
  const existing = await deps.stremioTokensRepo.get(userId)
  const record = existing ?? (await deps.stremioTokensRepo.ensure(await newTokenRecord(secret, userId)))
  const token = await deriveStremioToken(secret, record.tokenId)
  const tokenHash = await hashSecret(token)
  if (tokenHash !== record.tokenHash) {
    // The signing secret changed since this row was written (for example after moving to
    // AIRKINO_SECRET); rehash the stored row so the link shown in Settings authenticates.
    await deps.stremioTokensRepo.put({ ...record, tokenHash })
  }
  return token
}

/** Replaces the user's addon token; links with the old one stop working. */
export async function resetStremioToken(deps: Deps, secret: string, userId: string): Promise<string> {
  const record = await newTokenRecord(secret, userId)
  await deps.stremioTokensRepo.put(record)
  return deriveStremioToken(secret, record.tokenId)
}

/** The user an addon token belongs to, or null. */
export async function authenticateStremioToken(deps: Deps, token: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null
  const record = await deps.stremioTokensRepo.getByHash(await hashSecret(token))
  return record?.userId ?? null
}

async function newTokenRecord(secret: string, userId: string) {
  const tokenId = crypto.randomUUID()
  const token = await deriveStremioToken(secret, tokenId)
  return { userId, tokenId, tokenHash: await hashSecret(token), createdAt: Date.now() }
}

// ─── Streams ────────────────────────────────────────────────────────────────

export interface StremioStream {
  name: string
  description: string
  url: string
  behaviorHints: { bingeGroup: string; notWebReady?: boolean; filename?: string; videoSize?: number }
}

export interface StreamLinks {
  /** The URL a play ticket is appended to. */
  play: string
  /** The URL a live ticket is appended to. */
  live: string
}

/**
 * The streams of a film or episode: what the media index holds first, as cached,
 * and otherwise the best releases the enabled indexers find, to stream while they
 * download. A title the addon cannot read gets no streams.
 */
export async function listStremioStreams(
  deps: Deps,
  ticketSecret: string,
  input: { userId: string; type: string; id: string; links: StreamLinks },
): Promise<StremioStream[]> {
  const title = parseStremioId(input.type, input.id)
  if (!title) return []
  const cached = await cachedStreams(deps, ticketSecret, input.userId, title, input.links)
  if (cached.length > 0) return cached
  try {
    return await liveStreams(deps, ticketSecret, input.userId, title, input.links)
  } catch (error) {
    // Stremio shows an empty list as "no streams"; an error page would only say less.
    console.warn(
      JSON.stringify({
        event: 'stremio.live_streams.failed',
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
    return []
  }
}

async function cachedStreams(
  deps: Deps,
  ticketSecret: string,
  userId: string,
  title: StremioTitleId,
  links: StreamLinks,
): Promise<StremioStream[]> {
  const { items } = await deps.mediaFilesRepo.list({
    imdbId: title.imdbId,
    ...(title.type === 'series' ? { seasonNumber: title.season ?? 0, episodeNumber: title.episode ?? 0 } : {}),
    page: 1,
    pageSize: 20,
  })
  const files = items.filter((file) => file.mediaType === (title.type === 'movie' ? 'movie' : 'series'))
  return Promise.all(
    files.map(async (file) => {
      const ticket: Omit<PlayTicket, 'exp'> = {
        kind: 'play',
        userId,
        storageId: file.storageId,
        objectKey: file.objectKey,
      }
      return {
        name: `Airkino\n⚡ 已缓存`,
        description: `⚡ 已缓存 · ${qualityLabel(file.quality)}\n${file.fileName}`,
        url: `${links.play}/${await issueStremioTicket(ticketSecret, ticket)}`,
        behaviorHints: {
          bingeGroup: `airkino-cached-${file.quality.resolution}`,
          ...(webReady(file.fileName) ? {} : { notWebReady: true }),
          filename: file.fileName,
          videoSize: file.sizeBytes,
        },
      }
    }),
  )
}

async function liveStreams(
  deps: Deps,
  ticketSecret: string,
  userId: string,
  title: StremioTitleId,
  links: StreamLinks,
): Promise<StremioStream[]> {
  const source = await resolveSourceTarget(deps, 'tmdb')
  const found = await deps.mediaProvider.findByImdbId(source, title.imdbId)
  if (!found || found.kind !== (title.type === 'movie' ? 'movie' : 'tv')) return []
  const mediaKey = buildTmdbMediaKey(found.kind, found.tmdbId)
  const viewer = await stremioViewer(deps, userId)
  const active = await activeDownloadStreams(deps, ticketSecret, viewer, title, mediaKey, found.title, links)
  const activeHashes = new Set(active.hashes)

  const rules = await getFulfilmentRules(deps)
  // Stremio plays H.265/HDR/MKV natively, so browser-codec preference is not applied here.
  const stremioRules: FulfilmentRules = { ...rules, video: { ...rules.video, preferBrowserPlayable: false } }
  const target: FulfilmentTarget =
    title.type === 'movie'
      ? { kind: 'movie' }
      : { kind: 'tv', seasonNumber: title.season, episodeNumber: title.episode }
  const inputs: IndexerSearchInput[] = [
    {
      query: releaseQuery(found.title, found.year, title),
      title: found.title,
      year: found.year ?? undefined,
      kind: found.kind,
      imdbId: title.imdbId,
      tmdbId: found.tmdbId,
    },
    ...(title.type === 'series'
      ? [
          {
            query: `${found.title} ${seasonSearchToken(title.season ?? 0)}`,
            title: found.title,
            year: found.year ?? undefined,
            kind: found.kind,
            imdbId: title.imdbId,
            tmdbId: found.tmdbId,
          },
        ]
      : []),
  ]

  let ranked: ReturnType<typeof rankReleases> = []
  try {
    const outcome = await searchIndexersInPriority(deps, 'video', inputs, (releases) => {
      const picks = rankReleases(stremioRules, target, releases)
      return picks.length > 0 ? picks : null
    })
    ranked = outcome.choice ?? []
  } catch (error) {
    if (active.streams.length === 0) throw error
    console.warn(
      JSON.stringify({
        event: 'stremio.live_streams.search_failed',
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  }

  const candidates = ranked
    .map(({ release }) => ({ release, magnet: releaseMagnet(release) }))
    .filter((candidate): candidate is { release: IndexerSearchItem; magnet: { uri: string; infoHash: string } } =>
      Boolean(candidate.magnet && !activeHashes.has(candidate.magnet.infoHash)),
    )
    .slice(0, LIVE_CANDIDATE_LIMIT)

  const live = await Promise.all(
    candidates.map(async ({ release, magnet }) => {
      const ticket: Omit<LiveTicket, 'exp'> = {
        kind: 'live',
        userId,
        magnet: magnet.uri,
        infoHash: magnet.infoHash,
        mediaKey,
        title: release.title,
        season: title.season,
        episode: title.episode,
      }
      const analysis = analyzeIndexerRelease(release)
      const quality = qualityLabel({ resolution: analysis.resolution.id, source: analysis.source.id })
      const seeders = release.seeders === null ? '' : ` · 👤 ${release.seeders}`
      return {
        name: `Airkino\n▶ 边下边播`,
        description: `▶ 边下边播 · ${quality}${seeders}\n${release.title}`,
        url: `${links.live}/${await issueStremioTicket(ticketSecret, ticket)}`,
        behaviorHints: { bingeGroup: `airkino-live-${analysis.resolution.id}`, notWebReady: true },
      }
    }),
  )
  return [...active.streams, ...live]
}

async function activeDownloadStreams(
  deps: Deps,
  ticketSecret: string,
  viewer: Viewer,
  title: StremioTitleId,
  mediaKey: string,
  foundTitle: string,
  links: StreamLinks,
): Promise<{ streams: StremioStream[]; hashes: string[] }> {
  const running = (await deps.downloadsRepo.listForMedia?.([mediaKey], ACTIVE_STATUSES)) ?? []
  const torrents = running.filter((download) => download.spec.sourceType !== 'http')
  if (torrents.length === 0) return { streams: [], hashes: [] }
  const requests = viewer.isAdmin
    ? []
    : ((await deps.requestsRepo?.listByDownloads(torrents.map((download) => download.id))) ?? [])
  const seen = new Set<string>()
  const playable = torrents.filter((download) => {
    const requesters = requests.filter((req) => req.downloadId === download.id).map((req) => req.requestedByUserId)
    if (!mayOpenDownload(viewer, download, requesters)) return false
    const label = download.spec.title ?? download.resultName ?? ''
    if (title.type === 'series' && label && !releaseFitsTitle(label, title)) return false
    const key = downloadInfoHash(download) ?? download.id
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  const hashes: string[] = []
  const streams = await Promise.all(
    playable.map(async (download) => {
      const label = download.spec.title ?? download.resultName ?? foundTitle
      const infoHash = downloadInfoHash(download) ?? ''
      if (infoHash) hashes.push(infoHash)
      const magnet =
        download.spec.sourceType === 'magnet'
          ? download.spec.uri
          : infoHash
            ? `magnet:?xt=urn:btih:${infoHash}`
            : download.resourceRef
      const ticket: Omit<LiveTicket, 'exp'> = {
        kind: 'live',
        userId: viewer.userId,
        downloadId: download.id,
        magnet,
        infoHash,
        mediaKey,
        title: label,
        season: title.season,
        episode: title.episode,
      }
      const analysis = analyzeIndexerRelease({
        title: label,
        fileName: download.resultName ?? null,
        categories: [],
        indexerFlags: [],
        seeders: null,
        publishDate: null,
        size: download.totalBytes,
        imdbId: null,
        tmdbId: null,
        tvdbId: null,
      })
      const quality = qualityLabel({ resolution: analysis.resolution.id, source: analysis.source.id })
      return {
        name: `Airkino\n▶ 正在下载`,
        description: `▶ 正在下载 · ${quality}\n${label}`,
        url: `${links.live}/${await issueStremioTicket(ticketSecret, ticket)}`,
        behaviorHints: { bingeGroup: `airkino-live-${analysis.resolution.id}`, notWebReady: true },
      }
    }),
  )
  return { streams, hashes }
}

// ─── Playing ────────────────────────────────────────────────────────────────

/** Plays an archived file the media index holds, the way its storage plays files. */
export function openCachedFile(
  deps: Deps,
  credentialsSecret: string,
  ticket: PlayTicket,
  input: { range?: string; method: 'GET' | 'HEAD' },
): Promise<DownloadStream> {
  return openArchivedFile(deps, credentialsSecret, {
    storageId: ticket.storageId,
    objectKey: ticket.objectKey,
    ...input,
  })
}

/**
 * Plays a release while it downloads. The user's download of the release is
 * reused while it runs or once it is archived; otherwise a new one starts, unless
 * the user already has `limit` streams downloading.
 */
export async function openLiveStream(
  deps: Deps,
  env: Env,
  credentialsSecret: string,
  input: { ticket: LiveTicket; range?: string; method?: 'GET' | 'HEAD'; limit: number },
  timing: StreamTiming & { filesWaitMs?: number; filesPollMs?: number } = {},
): Promise<DownloadStream> {
  const { ticket } = input
  const viewer = await stremioViewer(deps, ticket.userId)
  const download = await streamDownload(deps, env, viewer, ticket, input.limit)
  const file = await waitForFile(deps, viewer, download, ticket, timing)
  return openDownloadStream(
    deps,
    credentialsSecret,
    {
      viewer,
      downloadId: download.id,
      fileIdx: file.fileIdx,
      range: input.range,
      method: input.method,
    },
    timing,
  )
}

async function streamDownload(
  deps: Deps,
  env: Env,
  viewer: Viewer,
  ticket: LiveTicket,
  limit: number,
): Promise<DownloadRecord> {
  if (ticket.downloadId) {
    const existing =
      (await deps.downloadsRepo.findById?.(ticket.downloadId)) ??
      (await deps.downloadsRepo.get(ticket.userId, ticket.downloadId))
    if (existing && USABLE_STATUSES.includes(existing.status)) return existing
    if (existing && isRecentQuotaAbort(existing)) {
      throw new DownloadStreamError(
        'quota-exceeded',
        'This stream was stopped because the download quota was exceeded. Wait a few minutes or free an active download before trying again.',
      )
    }
  }
  const prefix = `${STREAM_KEY_PREFIX}${ticket.infoHash}:`
  const attempts = await deps.downloadsRepo.listByIdempotencyPrefix(ticket.userId, prefix)
  const usable = attempts.find((attempt) => USABLE_STATUSES.includes(attempt.status))
  if (usable) return usable
  const latestAttempt = latestDownload(attempts)
  if (latestAttempt && isRecentQuotaAbort(latestAttempt)) {
    throw new DownloadStreamError(
      'quota-exceeded',
      'This stream was stopped because the download quota was exceeded. Wait a few minutes or free an active download before trying again.',
    )
  }
  if (ticket.infoHash) {
    const runningForMedia = (await deps.downloadsRepo.listForMedia?.([ticket.mediaKey], USABLE_STATUSES)) ?? []
    const matching = runningForMedia.find((candidate) => downloadInfoHash(candidate) === ticket.infoHash)
    if (matching) {
      const requests = viewer.isAdmin ? [] : ((await deps.requestsRepo?.listByDownloads([matching.id])) ?? [])
      const requesters = requests.map((req) => req.requestedByUserId)
      if (mayOpenDownload(viewer, matching, requesters)) return matching
    }
  }
  const active = await deps.downloadsRepo.listByIdempotencyPrefix(ticket.userId, STREAM_KEY_PREFIX, ACTIVE_STATUSES)
  if (active.length >= limit) throw new LiveStreamLimitError(limit)
  // One key per attempt: concurrent requests for the same release share it, and
  // a release whose last attempt failed can be tried again.
  return startStreamingDownload(
    deps,
    env,
    { userId: ticket.userId, isAdmin: viewer.isAdmin },
    `${prefix}${attempts.length + 1}`,
    { magnet: ticket.magnet, title: ticket.title, mediaKey: ticket.mediaKey },
  )
}

async function waitForFile(
  deps: Deps,
  viewer: Viewer,
  download: DownloadRecord,
  ticket: LiveTicket,
  timing: { filesWaitMs?: number; filesPollMs?: number },
): Promise<TorrentFileEntry> {
  const deadline = Date.now() + (timing.filesWaitMs ?? FILES_WAIT_MS)
  for (;;) {
    const current = await deps.downloadsRepo.get(download.userId, download.id)
    if (current?.status === 'completed') {
      return pickOrFail(await listStreamableFiles(deps, viewer, current.id), ticket)
    }
    if (!current || !ACTIVE_STATUSES.includes(current.status)) {
      if (current?.status === 'canceled' && current.error === QUOTA_EXCEEDED_ERROR) {
        throw new DownloadStreamError(
          'quota-exceeded',
          'This stream was stopped because the download quota was exceeded.',
        )
      }
      throw new DownloadStreamError('not-streamable', 'The download stopped before it could be played.')
    }
    const layout = await deps.downloaderHub?.getStreamLayout(current.downloaderId, current.id)
    if (layout) {
      const files = layout.files
        .filter((file) => file.length > 0)
        .map((file) => ({ fileIdx: file.fileIdx, path: file.path, sizeBytes: file.length }))
      return pickOrFail(files, ticket)
    }
    if (Date.now() >= deadline) {
      throw new DownloadStreamError('piece-timeout', 'The downloader has not found the torrent yet.')
    }
    await new Promise((resolve) => setTimeout(resolve, timing.filesPollMs ?? FILES_POLL_MS))
  }
}

function pickOrFail(files: readonly TorrentFileEntry[], ticket: LiveTicket): TorrentFileEntry {
  const file = pickStreamFile(files, ticket)
  if (!file) throw new StremioFileNotFoundError()
  return file
}

async function stremioViewer(deps: Deps, userId: string): Promise<Viewer> {
  const member = await deps.membersRepo?.get?.(userId)
  return { userId, isAdmin: member?.role === 'admin' }
}

function downloadInfoHash(download: DownloadRecord): string | null {
  const direct = download.infoHash?.trim()
  if (direct && /^[0-9a-f]{40}$/i.test(direct)) return direct.toLowerCase()
  const match = /xt=urn:btih:([0-9a-f]{40})/i.exec(download.spec.uri)
  return match?.[1] ? match[1].toLowerCase() : null
}

function webReady(fileName: string): boolean {
  return /\.(mp4|m4v|webm)$/i.test(fileName)
}

function latestDownload(records: readonly DownloadRecord[]): DownloadRecord | null {
  let latest: DownloadRecord | null = null
  let latestTime = Number.NEGATIVE_INFINITY
  for (const record of records) {
    const time = Date.parse(record.updatedAt || record.createdAt)
    if (!latest || (Number.isFinite(time) && time >= latestTime)) {
      latest = record
      latestTime = Number.isFinite(time) ? time : latestTime
    }
  }
  return latest
}

function isRecentQuotaAbort(record: DownloadRecord, now = Date.now()): boolean {
  if (record.status !== 'canceled' || record.error !== QUOTA_EXCEEDED_ERROR) return false
  const abortedAt = Date.parse(record.updatedAt || record.createdAt)
  return Number.isFinite(abortedAt) && now - abortedAt < QUOTA_ABORT_COOLDOWN_MS
}
