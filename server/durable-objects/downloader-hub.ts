import { createDeps, resolveRuntimeEnv } from '@server/composition'
import type { StreamFile, StreamLayout } from '@server/domain/download-stream'
import type { RawEnv } from '@server/env'
import { STREAM_READAHEAD_BYTES } from '@server/usecases/download-streams'
import { recordNodePresence } from '@server/usecases/downloaders'
import { meterHostedTraffic } from '@server/usecases/editions'
import { notifyDownloadFailed } from '@server/usecases/notifications'
import type {
  AgentTaskAssignment,
  DownloaderHubStatus,
  StreamPieceWait,
  StreamPieceWaitResult,
} from '@server/usecases/ports'

interface AgentSocketAttachment {
  downloaderId: string
  connectedAt: string
  lastSeenAt: string
  agentVersion: string | null
}

type AgentInboundMessage =
  | {
      type: 'worker.hello'
      agentVersion?: string
      capabilities?: string[]
      platform?: string
    }
  | {
      type: 'task.metadata'
      downloadId: string
      infoHash?: string
      totalBytes?: number
      name?: string
      /** The torrent's piece layout, sent once its metadata arrived. */
      pieceLength?: number
      pieceCount?: number
      files?: Array<{ index: number; path: string; offset: number; length: number }>
    }
  | {
      type: 'task.progress'
      downloadId: string
      stage?: 'downloading' | 'uploading'
      downloadedBytes?: number
      storageUploadedBytes?: number
      totalBytes?: number
      downloadBps?: number
      storageUploadBps?: number
    }
  | {
      type: 'task.failed'
      downloadId: string
      error?: string
    }
  | {
      type: 'task.abort'
      downloadId: string
      reason?: string
    }
  | {
      type: 'task.cancel'
      downloadId: string
      reason?: string
    }

const AGENT_TAG = 'agent'

/** Tags a session opened with a node key, so replacing that key closes it. */
function nodeKeyTag(keyThumbprint: string) {
  return `node-key:${keyThumbprint}`
}

type PieceWaiter = (result: StreamPieceWaitResult) => void

export class DownloaderHub {
  /** Stream requests waiting for a piece, by `${downloadId}:${piece}`. */
  private readonly waiters = new Map<string, Set<PieceWaiter>>()

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: RawEnv,
  ) {
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS pending_assignments (
        download_id TEXT PRIMARY KEY NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `)
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS stream_layouts (
        download_id TEXT PRIMARY KEY NOT NULL,
        layout_json TEXT NOT NULL
      )
    `)
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS stream_pieces (
        download_id TEXT NOT NULL,
        piece INTEGER NOT NULL,
        PRIMARY KEY (download_id, piece)
      )
    `)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/session') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 })
      }
      const downloaderId = request.headers.get('X-Airkino-Downloader-Id')?.trim()
      if (!downloaderId) {
        return new Response('Missing downloader session identity', { status: 400 })
      }

      const pair = new WebSocketPair()
      const [client, server] = Object.values(pair)
      const now = new Date().toISOString()
      const attachment: AgentSocketAttachment = {
        downloaderId,
        connectedAt: now,
        lastSeenAt: now,
        agentVersion: null,
      }
      const nodeKey = request.headers.get('X-Airkino-Node-Key')?.trim()
      this.ctx.acceptWebSocket(server, nodeKey ? [AGENT_TAG, nodeKeyTag(nodeKey)] : [AGENT_TAG])
      server.serializeAttachment(attachment)
      return new Response(null, { status: 101, webSocket: client })
    }

    if (request.method === 'POST' && url.pathname === '/close') {
      const { keyThumbprint } = (await request.json()) as { keyThumbprint?: string }
      const sockets = this.ctx.getWebSockets(keyThumbprint ? nodeKeyTag(keyThumbprint) : AGENT_TAG)
      for (const ws of sockets) ws.close(4401, 'Session revoked')
      return Response.json({ closed: sockets.length })
    }

    if (request.method === 'GET' && url.pathname === '/status') {
      return Response.json(this.readStatus())
    }

    if (request.method === 'POST' && url.pathname === '/dispatch') {
      const assignment = (await request.json()) as AgentTaskAssignment
      const sockets = this.ctx.getWebSockets(AGENT_TAG)
      if (sockets.length > 0) {
        const serialized = JSON.stringify(assignment)
        for (const ws of sockets) {
          ws.send(serialized)
        }
        return Response.json({ delivered: true, queued: false })
      }
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO pending_assignments (download_id, payload_json, created_at) VALUES (?, ?, ?)',
        assignment.downloadId,
        JSON.stringify(assignment),
        Date.now(),
      )
      return Response.json({ delivered: false, queued: true })
    }

    if (request.method === 'POST' && (url.pathname === '/cancel' || url.pathname === '/abort')) {
      const payload = (await request.json()) as { downloadId: string; reason?: string }
      this.ctx.storage.sql.exec('DELETE FROM pending_assignments WHERE download_id = ?', payload.downloadId)
      const messageType = url.pathname === '/cancel' ? 'task.cancel' : 'task.abort'
      const sockets = this.ctx.getWebSockets(AGENT_TAG)
      const serialized = JSON.stringify({ type: messageType, downloadId: payload.downloadId, reason: payload.reason })
      for (const ws of sockets) {
        ws.send(serialized)
      }
      return Response.json({ delivered: sockets.length > 0 })
    }

    if (request.method === 'GET' && url.pathname === '/stream/layout') {
      const layout = this.readLayout(url.searchParams.get('downloadId') ?? '')
      return layout ? Response.json(layout) : new Response('Not found', { status: 404 })
    }

    if (request.method === 'POST' && url.pathname === '/stream/wait') {
      const wait = (await request.json()) as StreamPieceWait
      return Response.json({ result: await this.waitForPiece(wait) })
    }

    if (request.method === 'POST' && url.pathname === '/stream/piece') {
      const { downloadId, piece } = (await request.json()) as { downloadId: string; piece: number }
      this.ctx.storage.sql.exec(
        'INSERT OR IGNORE INTO stream_pieces (download_id, piece) VALUES (?, ?)',
        downloadId,
        piece,
      )
      this.wake(`${downloadId}:${piece}`, 'stored')
      return Response.json({ ok: true })
    }

    if (request.method === 'POST' && url.pathname === '/stream/release') {
      const { downloadId } = (await request.json()) as { downloadId: string }
      this.releaseStream(downloadId)
      return Response.json({ ok: true })
    }

    return new Response('Not found', { status: 404 })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return
    let parsed: AgentInboundMessage
    try {
      parsed = JSON.parse(message) as AgentInboundMessage
    } catch {
      ws.send(JSON.stringify({ type: 'hub.error', detail: 'Invalid JSON frame.' }))
      return
    }

    const attachment = (ws.deserializeAttachment() as AgentSocketAttachment | null) ?? null
    if (!attachment) return

    const nowIso = new Date().toISOString()
    attachment.lastSeenAt = nowIso

    if (parsed.type === 'worker.hello') {
      attachment.agentVersion = typeof parsed.agentVersion === 'string' ? parsed.agentVersion : attachment.agentVersion
      ws.serializeAttachment(attachment)
      ws.send(
        JSON.stringify({
          type: 'hub.welcome',
          downloaderId: attachment.downloaderId,
          serverTime: Date.now(),
        }),
      )
      this.flushPendingAssignments(ws)
      await this.recordPresence(attachment.downloaderId, {
        online: true,
        at: nowIso,
        agentVersion: attachment.agentVersion,
        platform: typeof parsed.platform === 'string' ? parsed.platform : null,
      })
      return
    }

    ws.serializeAttachment(attachment)

    if (!('downloadId' in parsed) || typeof parsed.downloadId !== 'string' || !parsed.downloadId) {
      return
    }

    await this.applyTaskEvent(attachment.downloaderId, parsed)
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason)
    } catch {
      // Socket already closed.
    }
    await this.recordClosed(ws)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'WebSocket error')
    } catch {
      // Socket already closed.
    }
    await this.recordClosed(ws)
  }

  /** When a downloader's last session closes, its node is offline from the time it was last heard. */
  private async recordClosed(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as AgentSocketAttachment | null
    if (!attachment) return
    const open = this.ctx.getWebSockets(AGENT_TAG).filter((socket) => socket !== ws && socket.readyState === 1)
    if (open.length > 0) return
    await this.recordPresence(attachment.downloaderId, { online: false, at: attachment.lastSeenAt })
  }

  private async recordPresence(
    downloaderId: string,
    presence: { online: boolean; at: string; agentVersion?: string | null; platform?: string | null },
  ): Promise<void> {
    try {
      await recordNodePresence(await this.deps(), downloaderId, presence)
    } catch (error) {
      console.warn('Could not record node presence', error)
    }
  }

  /** The app's dependencies, with the secrets and site origin the variables leave unset filled in. */
  private async deps() {
    return createDeps(await resolveRuntimeEnv(this.env))
  }

  private readStatus(): DownloaderHubStatus {
    const sockets = this.ctx.getWebSockets(AGENT_TAG)
    let connectedAt: string | null = null
    let lastSeenAt: string | null = null
    let agentVersion: string | null = null

    for (const ws of sockets) {
      const attachment = ws.deserializeAttachment() as AgentSocketAttachment | null
      if (!attachment) continue
      if (!connectedAt || attachment.connectedAt > connectedAt) connectedAt = attachment.connectedAt
      if (!lastSeenAt || attachment.lastSeenAt > lastSeenAt) lastSeenAt = attachment.lastSeenAt
      if (attachment.agentVersion) agentVersion = attachment.agentVersion
    }

    return {
      online: sockets.length > 0,
      connectionCount: sockets.length,
      connectedAt,
      lastSeenAt,
      agentVersion,
    }
  }

  private flushPendingAssignments(ws: WebSocket): void {
    const rows = this.ctx.storage.sql
      .exec<{ download_id: string; payload_json: string }>(
        'SELECT download_id, payload_json FROM pending_assignments ORDER BY created_at ASC',
      )
      .toArray()
    for (const row of rows) {
      ws.send(row.payload_json)
      this.ctx.storage.sql.exec('DELETE FROM pending_assignments WHERE download_id = ?', row.download_id)
    }
  }

  /** Applies an agent event to a download of any user, as long as it runs on this agent's downloader. */
  private async applyTaskEvent(downloaderId: string, event: AgentInboundMessage): Promise<void> {
    if (event.type === 'worker.hello') return
    const deps = await this.deps()
    const current = await deps.downloadsRepo.getAssigned(downloaderId, event.downloadId)
    if (!current) return
    const { userId } = current
    if (current.status === 'completed' || current.status === 'canceled') return

    if (event.type === 'task.metadata') {
      const layout = streamLayout(event)
      if (layout) {
        this.ctx.storage.sql.exec(
          'INSERT OR REPLACE INTO stream_layouts (download_id, layout_json) VALUES (?, ?)',
          current.id,
          JSON.stringify(layout),
        )
      }
      await deps.downloadsRepo.update(userId, current.id, current.updatedAt, {
        status: current.status === 'submitted' || current.status === 'queued' ? 'running' : current.status,
        stage: current.stage ?? 'downloading',
        infoHash:
          typeof event.infoHash === 'string' && event.infoHash.trim() ? event.infoHash.trim() : current.infoHash,
        totalBytes:
          typeof event.totalBytes === 'number' && event.totalBytes >= 0
            ? Math.trunc(event.totalBytes)
            : current.totalBytes,
        resultName: typeof event.name === 'string' && event.name.trim() ? event.name.trim() : current.resultName,
      })
      return
    }

    if (event.type === 'task.progress') {
      const downloadedBytes =
        typeof event.downloadedBytes === 'number' && event.downloadedBytes >= 0
          ? Math.trunc(event.downloadedBytes)
          : current.downloadedBytes
      const storageUploadedBytes =
        typeof event.storageUploadedBytes === 'number' && event.storageUploadedBytes >= 0
          ? Math.trunc(event.storageUploadedBytes)
          : current.storageUploadedBytes
      const updated = await deps.downloadsRepo.update(userId, current.id, current.updatedAt, {
        status: 'running',
        stage: event.stage ?? current.stage ?? 'downloading',
        downloadedBytes,
        storageUploadedBytes,
        totalBytes:
          typeof event.totalBytes === 'number' && event.totalBytes >= 0
            ? Math.trunc(event.totalBytes)
            : current.totalBytes,
        downloadBps:
          typeof event.downloadBps === 'number' && event.downloadBps >= 0
            ? Math.trunc(event.downloadBps)
            : current.downloadBps,
        storageUploadBps:
          typeof event.storageUploadBps === 'number' && event.storageUploadBps >= 0
            ? Math.trunc(event.storageUploadBps)
            : current.storageUploadBps,
      })
      // Hosted traffic is metered per instance from the first day (ADR 0010); a stale write is not counted.
      if (updated) {
        await meterHostedTraffic(deps, {
          downloaderId,
          previous: current,
          next: { downloadedBytes, storageUploadedBytes },
        })
      }
      return
    }

    if (event.type === 'task.failed') {
      const failed = await deps.downloadsRepo.update(userId, current.id, current.updatedAt, {
        status: 'failed',
        error: event.error?.trim() || 'Agent task failed.',
        downloadBps: 0,
        storageUploadBps: 0,
      })
      this.releaseStream(current.id)
      await deps.streamBuffer.deleteDownload(current.id)
      if (failed && current.status !== 'failed') await notifyDownloadFailed(deps, failed)
      return
    }

    if (event.type === 'task.abort' || event.type === 'task.cancel') {
      await deps.downloadsRepo.update(userId, current.id, current.updatedAt, {
        status: 'canceled',
        error: event.reason?.trim() || null,
        downloadBps: 0,
        storageUploadBps: 0,
        cancellationCreatedAt: current.cancellationCreatedAt ?? new Date().toISOString(),
      })
      this.releaseStream(current.id)
      await deps.streamBuffer.deleteDownload(current.id)
    }
  }

  private readLayout(downloadId: string): StreamLayout | null {
    const row = this.ctx.storage.sql
      .exec<{ layout_json: string }>('SELECT layout_json FROM stream_layouts WHERE download_id = ?', downloadId)
      .toArray()[0]
    return row ? (JSON.parse(row.layout_json) as StreamLayout) : null
  }

  /**
   * Rings the agent with the position a player waits at, then waits until the
   * piece is stored. A piece stored before the wait began answers at once.
   */
  private waitForPiece(wait: StreamPieceWait): Promise<StreamPieceWaitResult> {
    const stored = this.ctx.storage.sql
      .exec('SELECT 1 FROM stream_pieces WHERE download_id = ? AND piece = ?', wait.downloadId, wait.piece)
      .toArray()
    if (stored.length > 0) return Promise.resolve('stored')
    if (!this.readLayout(wait.downloadId)) return Promise.resolve('released')
    const sockets = this.ctx.getWebSockets(AGENT_TAG)
    if (sockets.length === 0) return Promise.resolve('offline')

    const message = JSON.stringify({
      type: 'stream.want',
      downloadId: wait.downloadId,
      fileIdx: wait.fileIdx,
      offset: wait.offset,
      length: STREAM_READAHEAD_BYTES,
    })
    for (const ws of sockets) ws.send(message)

    const key = `${wait.downloadId}:${wait.piece}`
    return new Promise((resolve) => {
      const waiters = this.waiters.get(key) ?? new Set<PieceWaiter>()
      this.waiters.set(key, waiters)
      const timer = setTimeout(() => settle('timeout'), wait.timeoutMs)
      const settle: PieceWaiter = (result) => {
        clearTimeout(timer)
        waiters.delete(settle)
        if (waiters.size === 0 && this.waiters.get(key) === waiters) this.waiters.delete(key)
        resolve(result)
      }
      waiters.add(settle)
    })
  }

  private wake(key: string, result: StreamPieceWaitResult): void {
    for (const settle of [...(this.waiters.get(key) ?? [])]) settle(result)
  }

  private releaseStream(downloadId: string): void {
    this.ctx.storage.sql.exec('DELETE FROM stream_layouts WHERE download_id = ?', downloadId)
    this.ctx.storage.sql.exec('DELETE FROM stream_pieces WHERE download_id = ?', downloadId)
    for (const key of [...this.waiters.keys()]) {
      if (key.startsWith(`${downloadId}:`)) this.wake(key, 'released')
    }
  }
}

/** The layout a task.metadata frame carries, when it is a complete one. */
function streamLayout(event: Extract<AgentInboundMessage, { type: 'task.metadata' }>): StreamLayout | null {
  const { pieceLength, pieceCount, totalBytes, files } = event
  if (
    !Number.isInteger(pieceLength) ||
    !Number.isInteger(pieceCount) ||
    !Number.isInteger(totalBytes) ||
    !Array.isArray(files) ||
    (pieceLength as number) <= 0 ||
    (pieceCount as number) <= 0
  ) {
    return null
  }
  const streamFiles: StreamFile[] = files.map((file) => ({
    fileIdx: file.index,
    path: file.path,
    offset: file.offset,
    length: file.length,
  }))
  return {
    pieceLength: pieceLength as number,
    pieceCount: pieceCount as number,
    totalLength: totalBytes as number,
    files: streamFiles,
  }
}
