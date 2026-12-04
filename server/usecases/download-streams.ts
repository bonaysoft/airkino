// Streaming a download while it downloads (ADR 0004).
//
// A player's Range request is answered from verified torrent pieces the agent
// uploads into the stream buffer. A piece that is not there yet is asked for
// through the downloader's hub, which has the agent fetch it (and what follows
// it) first and wakes the request once it is stored. Once the download is
// archived, its pieces are deleted and playback is a redirect to a short-lived
// link of the archived file.

import { mayOpenDownload, type Viewer } from '@server/domain/availability'
import {
  type ByteRange,
  isVideoFile,
  type PieceSlice,
  pieceSize,
  pieceSlices,
  requestedRange,
  type StreamFile,
  type StreamLayout,
  streamContentType,
} from '@server/domain/download-stream'
import type { Env } from '@server/env'
import { type DownloadUploadTokenClaims, UploadTokenScopeMismatchError } from '@server/security/download-upload-token'
import { startDownloadTask } from './agent-dispatch'
import type { Deps } from './deps'
import { NoDownloaderOnlineError, pickAutomaticDownloader, rerouteQueuedDownloads } from './download-routing'
import { hashSecret } from './identity'
import type { DownloaderRecord, DownloadRecord } from './ports'
import type { RequestActor } from './requests'
import { ResourceConflictError, ResourceNotFoundError } from './resource-errors'
import { resolveStorageConfig } from './storages'
import { requireStorageGateway, storedFileAccess } from './stored-files'

const MiB = 1024 * 1024

/** How far past a player's position the agent fetches and uploads pieces. */
export const STREAM_READAHEAD_BYTES = 32 * MiB
/** How long a response waits for one piece before it gives up. */
export const STREAM_PIECE_WAIT_MS = 60_000
/**
 * How often a response waiting for a piece asks the agent for it again. The
 * agent keeps only the few positions asked for most recently, and forgets one
 * nobody asked for again, so a player reading at several positions at once
 * keeps each of them.
 */
export const STREAM_WANT_REFRESH_MS = 5_000
/** How long a response waits for a new torrent's metadata. */
export const STREAM_LAYOUT_WAIT_MS = 60_000
const STREAM_LAYOUT_POLL_MS = 1_000

const ACTIVE_STATUSES: ReadonlyArray<DownloadRecord['status']> = ['submitting', 'submitted', 'running', 'resuming']

export type DownloadStreamErrorReason =
  | 'not-streamable'
  | 'file-not-found'
  | 'range-not-satisfiable'
  | 'piece-timeout'
  | 'agent-offline'
  | 'link-unsupported'
  | 'invalid-piece'
  | 'not-ready'
  | 'quota-exceeded'

export class DownloadStreamError extends Error {
  constructor(
    readonly reason: DownloadStreamErrorReason,
    message: string,
    /** The file's size, for a range it cannot satisfy. */
    readonly size?: number,
  ) {
    super(message)
    this.name = 'DownloadStreamError'
  }
}

export interface StreamTiming {
  pieceWaitMs?: number
  wantRefreshMs?: number
  layoutWaitMs?: number
  layoutPollMs?: number
}

// ─── The agent's side ───────────────────────────────────────────────────────

/** Stores one verified piece the agent uploads and wakes the responses waiting for it. */
export async function storeStreamPiece(
  deps: Deps,
  claims: DownloadUploadTokenClaims,
  input: { downloadId: string; piece: number; length: number; body: ReadableStream<Uint8Array> },
): Promise<void> {
  if (claims.downloadId !== input.downloadId) throw new UploadTokenScopeMismatchError()
  const hub = requireHub(deps)
  const download = await deps.downloadsRepo.getAssigned(claims.downloaderId, input.downloadId)
  if (!download) throw new ResourceNotFoundError('Download not found.')
  if (!ACTIVE_STATUSES.includes(download.status)) {
    throw new ResourceConflictError('Pieces are only taken while the download runs.')
  }
  const layout = await hub.getStreamLayout(download.downloaderId, download.id)
  if (!layout) throw new DownloadStreamError('not-ready', 'The download has not reported its pieces yet.')
  const expected = pieceSize(layout, input.piece)
  if (expected === 0) throw new DownloadStreamError('invalid-piece', `Piece ${input.piece} is out of range.`)
  if (input.length !== expected) {
    throw new DownloadStreamError('invalid-piece', `Piece ${input.piece} is ${expected} bytes, not ${input.length}.`)
  }
  await deps.streamBuffer.putPiece(download.id, input.piece, input.body, input.length)
  // The download may have been archived or canceled while the piece was
  // stored, after its pieces were deleted: then this one goes too.
  const current = await deps.downloadsRepo.getAssigned(claims.downloaderId, download.id)
  if (!current || !ACTIVE_STATUSES.includes(current.status)) {
    await releaseDownloadStream(deps, download)
    throw new ResourceConflictError('Pieces are only taken while the download runs.')
  }
  await hub.pieceStored(download.downloaderId, download.id, input.piece)
}

/** Deletes the download's buffered pieces and ends the responses still waiting for them. */
export async function releaseDownloadStream(
  deps: Deps,
  download: Pick<DownloadRecord, 'id' | 'downloaderId'>,
): Promise<void> {
  await deps.streamBuffer.deleteDownload(download.id)
  await deps.downloaderHub?.releaseStream(download.downloaderId, download.id)
}

// ─── The player's side ──────────────────────────────────────────────────────

export interface StreamableFile {
  fileIdx: number
  path: string
  sizeBytes: number
}

/** The video files of a download a player can open, while it runs or once it is archived. */
export async function listStreamableFiles(deps: Deps, viewer: Viewer, downloadId: string): Promise<StreamableFile[]> {
  const download = await viewableDownload(deps, viewer, downloadId)
  if (download.status === 'completed') {
    const uploads = (await deps.downloadUploadsRepo?.listByDownload(download.id)) ?? []
    return uploads
      .filter((upload) => upload.status === 'completed' && upload.fileIdx !== null && isVideoFile(upload.fileName))
      .map((upload) => ({ fileIdx: upload.fileIdx as number, path: upload.fileName, sizeBytes: upload.totalBytes }))
      .sort((a, b) => a.fileIdx - b.fileIdx)
  }
  if (!ACTIVE_STATUSES.includes(download.status)) return []
  const layout = await requireHub(deps).getStreamLayout(download.downloaderId, download.id)
  return (layout?.files ?? [])
    .filter((file) => file.length > 0 && isVideoFile(file.path))
    .map((file) => ({ fileIdx: file.fileIdx, path: file.path, sizeBytes: file.length }))
}

export type DownloadStream =
  | { kind: 'redirect'; location: string }
  /** An archived file on a storage without links, read through the Worker. */
  | { kind: 'proxied'; response: Response }
  | {
      kind: 'bytes'
      size: number
      range: ByteRange
      partial: boolean
      contentType: string
      body: ReadableStream<Uint8Array>
      /** Settles when the body is complete, the player went away, or reading failed. */
      done: Promise<void>
    }

/**
 * Opens bytes of a download's file for a player. A running torrent download is
 * read from the stream buffer, waiting for pieces as the agent uploads them; an
 * archived one is a redirect to a short-lived link of its archived file, or, on a
 * storage without links, its bytes read through the Worker.
 */
export async function openDownloadStream(
  deps: Deps,
  credentialsSecret: string,
  input: { viewer: Viewer; downloadId: string; fileIdx: number; range?: string; method?: 'GET' | 'HEAD' },
  timing: StreamTiming = {},
): Promise<DownloadStream> {
  const download = await viewableDownload(deps, input.viewer, input.downloadId)
  if (download.status === 'completed') {
    return archivedFileStream(deps, credentialsSecret, download, {
      fileIdx: input.fileIdx,
      range: input.range,
      method: input.method ?? 'GET',
    })
  }
  if (!ACTIVE_STATUSES.includes(download.status) || download.spec.sourceType === 'http') {
    throw new DownloadStreamError('not-streamable', 'Only a running torrent download streams.')
  }
  const layout = await waitForLayout(deps, download, timing)
  const file = layout.files.find((candidate) => candidate.fileIdx === input.fileIdx && candidate.length > 0)
  if (!file) throw new DownloadStreamError('file-not-found', 'The download has no such file.')
  const range = requestedRange(input.range, file.length)
  if (!range) throw new DownloadStreamError('range-not-satisfiable', 'The range is outside the file.', file.length)

  const slices = pieceSlices(layout, file, range)
  // The first piece is waited for before the response starts, so a piece that
  // never arrives is a clear error instead of a body that breaks off.
  const [first] = slices
  if (first) await ensurePiece(deps, download, file, layout, first.piece, timing)

  const length = range.end - range.start + 1
  const { readable, writable } = new FixedLengthStream(length)
  const writer = writable.getWriter()
  // Rejects once the player stops reading (it seeked or closed), so a response
  // waiting for a piece gives up at once instead of after the wait limit.
  let gone = false
  const playerLeft = writer.closed.then(
    () => new Promise<never>(() => undefined),
    () => Promise.reject(new PlayerLeftError()),
  )
  playerLeft.catch(() => {
    gone = true
  })
  const left = () => gone
  const done = (async () => {
    try {
      for (const slice of slices) {
        const body = await Promise.race([readSlice(deps, download, file, layout, slice, timing, left), playerLeft])
        await copyTo(body, writer)
      }
      await writer.close()
    } catch (error) {
      // A player going away is how playback works: every seek drops a response.
      if (error instanceof PlayerLeftError) return
      console.error(
        JSON.stringify({
          event: 'download.stream.read_failed',
          downloadId: download.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      await writer.abort(error).catch(() => undefined)
    }
  })()

  return {
    kind: 'bytes',
    size: file.length,
    range,
    partial: input.range !== undefined,
    contentType: streamContentType(file.path),
    body: readable,
    done,
  }
}

class PlayerLeftError extends Error {
  constructor() {
    super('The player stopped reading.')
    this.name = 'PlayerLeftError'
  }
}

/** The bytes of one slice from the buffer, waiting for its piece when it is not there yet. */
async function readSlice(
  deps: Deps,
  download: DownloadRecord,
  file: StreamFile,
  layout: StreamLayout,
  slice: PieceSlice,
  timing: StreamTiming,
  left: () => boolean,
): Promise<ReadableStream<Uint8Array>> {
  const body = await deps.streamBuffer.readPiece(download.id, slice.piece, slice)
  if (body) return body
  await ensurePiece(deps, download, file, layout, slice.piece, timing, left)
  const late = await deps.streamBuffer.readPiece(download.id, slice.piece, slice)
  if (!late) throw new DownloadStreamError('not-streamable', 'The download stopped streaming.')
  return late
}

/**
 * Copies a piece's bytes to the player. A failed write means the player went
 * away; a failed read is the buffer's fault and is thrown as it is.
 */
async function copyTo(body: ReadableStream<Uint8Array>, writer: WritableStreamDefaultWriter<Uint8Array>) {
  const reader = body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    try {
      await writer.write(value)
    } catch {
      await reader.cancel().catch(() => undefined)
      throw new PlayerLeftError()
    }
  }
}

async function ensurePiece(
  deps: Deps,
  download: DownloadRecord,
  file: StreamFile,
  layout: StreamLayout,
  piece: number,
  timing: StreamTiming,
  left: () => boolean = () => false,
): Promise<void> {
  if (await deps.streamBuffer.hasPiece(download.id, piece)) return
  // Ask from the start of the piece, so the agent's readahead covers it whole.
  const offset = Math.max(0, piece * layout.pieceLength - file.offset)
  const deadline = Date.now() + (timing.pieceWaitMs ?? STREAM_PIECE_WAIT_MS)
  // Each wait asks the agent for the piece; asking again while the player
  // waits keeps the position among the few the agent fetches.
  for (;;) {
    const remaining = deadline - Date.now()
    const result = await requireHub(deps).waitForPiece(download.downloaderId, {
      downloadId: download.id,
      fileIdx: file.fileIdx,
      offset,
      piece,
      timeoutMs: Math.max(0, Math.min(remaining, timing.wantRefreshMs ?? STREAM_WANT_REFRESH_MS)),
    })
    if (result === 'stored') return
    if (result === 'offline') throw new DownloadStreamError('agent-offline', 'The downloader is offline.')
    if (result !== 'timeout') throw new DownloadStreamError('not-streamable', 'The download stopped streaming.')
    if (left()) throw new PlayerLeftError()
    if (Date.now() >= deadline) {
      throw new DownloadStreamError('piece-timeout', 'The downloader did not deliver the requested part in time.')
    }
  }
}

async function waitForLayout(deps: Deps, download: DownloadRecord, timing: StreamTiming): Promise<StreamLayout> {
  const hub = requireHub(deps)
  const deadline = Date.now() + (timing.layoutWaitMs ?? STREAM_LAYOUT_WAIT_MS)
  for (;;) {
    const layout = await hub.getStreamLayout(download.downloaderId, download.id)
    if (layout) return layout
    if (Date.now() >= deadline) {
      throw new DownloadStreamError('piece-timeout', 'The downloader has not found the torrent yet.')
    }
    await new Promise((resolve) => setTimeout(resolve, timing.layoutPollMs ?? STREAM_LAYOUT_POLL_MS))
  }
}

async function archivedFileStream(
  deps: Deps,
  credentialsSecret: string,
  download: DownloadRecord,
  input: { fileIdx: number; range?: string; method: 'GET' | 'HEAD' },
): Promise<DownloadStream> {
  const uploads = (await deps.downloadUploadsRepo?.listByDownload(download.id)) ?? []
  const upload = uploads.find((candidate) => candidate.status === 'completed' && candidate.fileIdx === input.fileIdx)
  if (!upload) throw new DownloadStreamError('file-not-found', 'The download has no such archived file.')
  return openArchivedFile(deps, credentialsSecret, {
    storageId: upload.storageId,
    objectKey: upload.objectKey,
    ...input,
  })
}

/** Plays a file of the media index: any signed-in member may play what the drive holds. */
export async function openIndexedFile(
  deps: Deps,
  credentialsSecret: string,
  input: { fileId: string; range?: string; method: 'GET' | 'HEAD' },
): Promise<DownloadStream> {
  const file = await deps.mediaFilesRepo.get(input.fileId)
  if (!file) throw new ResourceNotFoundError('File not found.')
  return openArchivedFile(deps, credentialsSecret, {
    storageId: file.storageId,
    objectKey: file.objectKey,
    range: input.range,
    method: input.method,
  })
}

/**
 * Opens an archived file for a player: a redirect to a short-lived link from its
 * storage, or, for a storage without links (Google Drive), its bytes through the Worker.
 */
export async function openArchivedFile(
  deps: Deps,
  credentialsSecret: string,
  input: { storageId: string; objectKey: string; range?: string; method: 'GET' | 'HEAD' },
): Promise<DownloadStream> {
  const { config } = await resolveStorageConfig(deps, credentialsSecret, input.storageId)
  const gateway = requireStorageGateway(deps, config.kind)
  // ZPan and Google Drive keep an upload somewhere other than its objectKey.
  const key = await gateway.locateUpload(config, input.objectKey)
  if (!key) throw new DownloadStreamError('file-not-found', 'The archived file is no longer in its storage.')
  const access = await storedFileAccess(gateway, config, key)
  if (!access) throw new DownloadStreamError('link-unsupported', 'The storage cannot hand out a playback link.')
  if (access.kind === 'redirect') return { kind: 'redirect', location: access.location }
  const response = await deps.storedFileProxy.fetch(access.request, { method: input.method, range: input.range })
  return { kind: 'proxied', response }
}

// ─── Starting a stream ──────────────────────────────────────────────────────

export interface StartStreamInput {
  /** A magnet link, or the torrent's BitTorrent v1 info hash. */
  magnet?: string
  infoHash?: string
  /** The file the agent fetches first; without it, the first player request says. */
  fileIdx?: number
  title?: string
  storageId?: string
  /** The title the finished download is indexed under, such as `tmdb:movie:550`. */
  mediaKey?: string
  /** What the download is for, such as `airkino:audiobook`, which decides where its files go. */
  category?: string
}

/**
 * Starts downloading a torrent to stream one of its files: the download runs
 * on an Airkino downloader the user can use, its agent fetches the file's
 * beginning first, and it is archived and indexed when it finishes like any
 * other download. The same idempotency key returns the same download.
 */
export async function startStreamingDownload(
  deps: Deps,
  env: Env,
  actor: RequestActor,
  idempotencyKey: string,
  input: StartStreamInput,
): Promise<DownloadRecord> {
  const uri = magnetUri(input)
  const requestHash = await hashSecret(
    JSON.stringify({ stream: uri, fileIdx: input.fileIdx, ...(input.mediaKey ? { mediaKey: input.mediaKey } : {}) }),
  )
  const existing = await deps.downloadsRepo.findByIdempotency(actor.userId, idempotencyKey)
  if (existing) {
    if (existing.requestHash !== requestHash) throw new ResourceConflictError('Idempotency-Key was reused.')
    return existing
  }
  const downloader = await pickDownloader(deps, env)
  const storage = input.storageId
    ? await deps.storagesRepo?.getEnabled(input.storageId)
    : await deps.storagesRepo?.getDefault()
  if (!storage) throw new ResourceConflictError('An enabled storage is required for airkino_agent downloads.')
  const infoHash = infoHashOf(uri)
  const now = new Date().toISOString()
  const record: DownloadRecord = {
    id: crypto.randomUUID(),
    userId: actor.userId,
    idempotencyKey,
    requestHash,
    resourceRef: uri,
    resourceKind: 'release',
    resourceKey: input.mediaKey ?? `btih:${infoHash}`,
    downloaderId: downloader.id,
    storageId: storage.id,
    infoHash,
    spec: {
      sourceType: 'magnet',
      uri,
      title: input.title,
      tags: [],
      ...(input.category ? { category: input.category } : {}),
    },
    status: 'submitting',
    stage: null,
    externalTaskId: null,
    downstreamStatus: null,
    downstreamRevision: null,
    downloadedBytes: 0,
    storageUploadedBytes: 0,
    totalBytes: null,
    downloadBps: 0,
    storageUploadBps: 0,
    resultObjectId: null,
    resultName: null,
    resultTargetFolder: null,
    error: null,
    suspensionCreatedAt: null,
    cancellationCreatedAt: null,
    legacyDownloadRecordId: null,
    downloaderNodeId: null,
    queueReason: null,
    autoRouted: true,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  }
  if (!(await deps.downloadsRepo.create(record))) {
    const raced = await deps.downloadsRepo.findByIdempotency(actor.userId, idempotencyKey)
    if (!raced || raced.requestHash !== requestHash) throw new ResourceConflictError('Idempotency-Key was reused.')
    return raced
  }
  const started = await startDownloadTask(deps, env, record, {
    downloader,
    ...(input.fileIdx === undefined ? {} : { stream: { fileIdx: input.fileIdx } }),
  })
  // Waiting in the cloud's queue, it moves to the next downloader in the order that is online.
  if (started.status !== 'queued') return started
  const [moved] = await rerouteQueuedDownloads(deps, env, started.id)
  return moved ?? started
}

/**
 * The first enabled Airkino downloader in the administrator's order whose node is connected.
 * Hosted capacity is the cloud's to count (ADR 0014): a hosted download waits in its queue
 * rather than being refused here.
 */
async function pickDownloader(deps: Deps, env: Env): Promise<DownloaderRecord> {
  requireHub(deps)
  try {
    return await pickAutomaticDownloader(deps, env.settings.downloaderOrder)
  } catch (error) {
    if (error instanceof NoDownloaderOnlineError) throw new DownloadStreamError('agent-offline', error.message)
    throw error
  }
}

const INFO_HASH = /^[0-9a-f]{40}$/i

function magnetUri(input: StartStreamInput): string {
  if (input.magnet?.trim()) {
    const magnet = input.magnet.trim()
    if (!magnet.toLowerCase().startsWith('magnet:?')) throw new ResourceConflictError('The magnet link is invalid.')
    infoHashOf(magnet)
    return magnet
  }
  const hash = input.infoHash?.trim() ?? ''
  if (!INFO_HASH.test(hash)) throw new ResourceConflictError('The info hash is invalid.')
  return `magnet:?xt=urn:btih:${hash.toLowerCase()}`
}

function infoHashOf(magnet: string): string {
  const match = /xt=urn:btih:([0-9a-f]{40})/i.exec(magnet)
  if (!match?.[1]) throw new ResourceConflictError('The magnet link has no BitTorrent v1 info hash.')
  return match[1].toLowerCase()
}

/**
 * A download the viewer may play: their own, any for an administrator, or one that
 * fulfils a request of theirs (domain/availability.ts `mayOpenDownload`). Any other
 * download is reported as not found, so its existence does not leak.
 */
async function viewableDownload(deps: Deps, viewer: Viewer, downloadId: string): Promise<DownloadRecord> {
  const own = await deps.downloadsRepo.get(viewer.userId, downloadId)
  if (own) return own
  const download = await deps.downloadsRepo.findById(downloadId)
  if (!download) throw new ResourceNotFoundError('Download not found.')
  const requesterIds = viewer.isAdmin
    ? []
    : (await deps.requestsRepo.listByDownloads([download.id])).map((request) => request.requestedByUserId)
  if (!mayOpenDownload(viewer, download, requesterIds)) throw new ResourceNotFoundError('Download not found.')
  return download
}

function requireHub(deps: Deps) {
  if (!deps.downloaderHub) throw new Error('Downloader hub is not configured.')
  return deps.downloaderHub
}
