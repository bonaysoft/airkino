// The built-in Stremio addon (ADR 0004). Stremio asks for the streams of a film
// or an episode by its IMDb id. What the media index holds is offered as cached
// and plays from its storage; otherwise the enabled indexers are searched and
// the best releases are offered to stream while they download on an Airkino
// downloader. Such a download is archived and indexed when it finishes, so the
// next request finds it cached.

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
import { buildTmdbMediaKey } from '@shared/media-key'
import { analyzeIndexerRelease } from '@shared/release-analysis'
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
import { searchIndexers } from './indexers'
import { resolveSourceTarget } from './media-sources'
import type { DownloadRecord, DownloadStatus } from './ports'

/** How many releases a title offers to stream while downloading. */
export const LIVE_CANDIDATE_LIMIT = 5
const FILES_WAIT_MS = 60_000
const FILES_POLL_MS = 1_000

const STREAM_KEY_PREFIX = 'stremio:'
const ACTIVE_STATUSES: readonly DownloadStatus[] = ['submitting', 'submitted', 'running']
const USABLE_STATUSES: readonly DownloadStatus[] = [...ACTIVE_STATUSES, 'completed']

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
  const releases = await searchIndexers(deps, {
    query: releaseQuery(found.title, found.year, title),
    title: found.title,
    year: found.year ?? undefined,
    kind: found.kind,
    imdbId: title.imdbId,
    tmdbId: found.tmdbId,
  })
  const mediaKey = buildTmdbMediaKey(found.kind, found.tmdbId)
  const candidates = releases
    .map((release) => ({ release, magnet: magnetOf(release) }))
    .filter((candidate): candidate is { release: IndexerSearchItem; magnet: { uri: string; infoHash: string } } =>
      Boolean(candidate.magnet),
    )
    .filter(({ release }) => releaseFitsTitle(release.title, title))
    .sort((a, b) => (b.release.seeders ?? 0) - (a.release.seeders ?? 0))
  const unique = candidates.filter(
    (candidate, index) =>
      candidates.findIndex((other) => other.magnet.infoHash === candidate.magnet.infoHash) === index,
  )
  return Promise.all(
    unique.slice(0, LIVE_CANDIDATE_LIMIT).map(async ({ release, magnet }) => {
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
  const download = await streamDownload(deps, env, ticket, input.limit)
  const file = await waitForFile(deps, download, ticket, timing)
  return openDownloadStream(
    deps,
    credentialsSecret,
    {
      viewer: { userId: ticket.userId, isAdmin: false },
      downloadId: download.id,
      fileIdx: file.fileIdx,
      range: input.range,
      method: input.method,
    },
    timing,
  )
}

async function streamDownload(deps: Deps, env: Env, ticket: LiveTicket, limit: number): Promise<DownloadRecord> {
  const prefix = `${STREAM_KEY_PREFIX}${ticket.infoHash}:`
  const attempts = await deps.downloadsRepo.listByIdempotencyPrefix(ticket.userId, prefix)
  const usable = attempts.find((attempt) => USABLE_STATUSES.includes(attempt.status))
  if (usable) return usable
  const active = await deps.downloadsRepo.listByIdempotencyPrefix(ticket.userId, STREAM_KEY_PREFIX, ACTIVE_STATUSES)
  if (active.length >= limit) throw new LiveStreamLimitError(limit)
  // One key per attempt: concurrent requests for the same release share it, and
  // a release whose last attempt failed can be tried again.
  return startStreamingDownload(
    deps,
    env,
    { userId: ticket.userId, isAdmin: false },
    `${prefix}${attempts.length + 1}`,
    { magnet: ticket.magnet, title: ticket.title, mediaKey: ticket.mediaKey },
  )
}

async function waitForFile(
  deps: Deps,
  download: DownloadRecord,
  ticket: LiveTicket,
  timing: { filesWaitMs?: number; filesPollMs?: number },
): Promise<TorrentFileEntry> {
  const deadline = Date.now() + (timing.filesWaitMs ?? FILES_WAIT_MS)
  for (;;) {
    const current = await deps.downloadsRepo.get(ticket.userId, download.id)
    if (current?.status === 'completed') {
      return pickOrFail(await listStreamableFiles(deps, { userId: ticket.userId, isAdmin: false }, current.id), ticket)
    }
    if (!current || !ACTIVE_STATUSES.includes(current.status)) {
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

function magnetOf(release: IndexerSearchItem): { uri: string; infoHash: string } | null {
  const fromMagnet = release.magnetUrl ? /xt=urn:btih:([0-9a-f]{40})/i.exec(release.magnetUrl)?.[1] : undefined
  if (fromMagnet && release.magnetUrl) return { uri: release.magnetUrl, infoHash: fromMagnet.toLowerCase() }
  const hash = release.infoHash?.trim()
  if (hash && /^[0-9a-f]{40}$/i.test(hash)) {
    return { uri: `magnet:?xt=urn:btih:${hash.toLowerCase()}`, infoHash: hash.toLowerCase() }
  }
  return null
}

function webReady(fileName: string): boolean {
  return /\.(mp4|m4v|webm)$/i.test(fileName)
}
