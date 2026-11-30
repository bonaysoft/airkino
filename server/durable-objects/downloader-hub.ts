import { createDeps } from '@server/composition'
import type { Env } from '@server/env'
import type { AgentTaskAssignment, DownloaderHubStatus } from '@server/usecases/ports'

interface AgentSocketAttachment {
  downloaderId: string
  userId: string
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

export class DownloaderHub {
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS pending_assignments (
        download_id TEXT PRIMARY KEY NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/session') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 })
      }
      const downloaderId = request.headers.get('X-Zme-Downloader-Id')?.trim()
      const userId = request.headers.get('X-Zme-User-Id')?.trim()
      if (!downloaderId || !userId) {
        return new Response('Missing downloader session identity', { status: 400 })
      }

      const pair = new WebSocketPair()
      const [client, server] = Object.values(pair)
      const now = new Date().toISOString()
      const attachment: AgentSocketAttachment = {
        downloaderId,
        userId,
        connectedAt: now,
        lastSeenAt: now,
        agentVersion: null,
      }
      this.ctx.acceptWebSocket(server, [AGENT_TAG])
      server.serializeAttachment(attachment)
      return new Response(null, { status: 101, webSocket: client })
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
      return
    }

    ws.serializeAttachment(attachment)

    if (!('downloadId' in parsed) || typeof parsed.downloadId !== 'string' || !parsed.downloadId) {
      return
    }

    await this.applyTaskEvent(attachment.userId, attachment.downloaderId, parsed)
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason)
    } catch {
      // Socket already closed.
    }
  }

  webSocketError(ws: WebSocket): void {
    try {
      ws.close(1011, 'WebSocket error')
    } catch {
      // Socket already closed.
    }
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

  private async applyTaskEvent(userId: string, downloaderId: string, event: AgentInboundMessage): Promise<void> {
    if (event.type === 'worker.hello') return
    const deps = createDeps(this.env)
    const current = await deps.downloadsRepo.get(userId, event.downloadId)
    if (!current || current.downloaderId !== downloaderId) return
    if (current.status === 'completed' || current.status === 'canceled') return

    if (event.type === 'task.metadata') {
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
      await deps.downloadsRepo.update(userId, current.id, current.updatedAt, {
        status: 'running',
        stage: event.stage ?? current.stage ?? 'downloading',
        downloadedBytes:
          typeof event.downloadedBytes === 'number' && event.downloadedBytes >= 0
            ? Math.trunc(event.downloadedBytes)
            : current.downloadedBytes,
        storageUploadedBytes:
          typeof event.storageUploadedBytes === 'number' && event.storageUploadedBytes >= 0
            ? Math.trunc(event.storageUploadedBytes)
            : current.storageUploadedBytes,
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
      return
    }

    if (event.type === 'task.failed') {
      await deps.downloadsRepo.update(userId, current.id, current.updatedAt, {
        status: 'failed',
        error: event.error?.trim() || 'Agent task failed.',
        downloadBps: 0,
        storageUploadBps: 0,
      })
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
    }
  }
}
