import type { LiveAudience } from '@server/modules/platform'
import type { LiveEvent } from '@shared/types/platform'

/**
 * Every signed-in browser's connection carries `members` and its member's own tag; an
 * administrator's also carries `admins`.
 */
const MEMBERS = 'members'
const ADMINS = 'admins'
const memberTag = (userId: string) => `member:${userId}`

/**
 * Holds the browsers' `GET /api/live` connections and pushes events to them. Connections are
 * hibernatable: between events the object leaves memory and bills nothing, and the browser's
 * keep-alive `ping` is answered without waking it.
 */
export class LiveHub {
  constructor(private readonly ctx: DurableObjectState) {
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/connect') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 })
      }
      const pair = new WebSocketPair()
      const [client, server] = Object.values(pair)
      const admin = request.headers.get('X-Airkino-Live-Audience') === ADMINS
      const member = request.headers.get('X-Airkino-Live-Member')
      const tags = [MEMBERS, ...(admin ? [ADMINS] : []), ...(member ? [memberTag(member)] : [])]
      this.ctx.acceptWebSocket(server, tags)
      return new Response(null, { status: 101, webSocket: client })
    }

    if (request.method === 'POST' && url.pathname === '/publish') {
      const { event, audience } = (await request.json()) as { event: LiveEvent; audience: LiveAudience }
      const sockets =
        typeof audience === 'object'
          ? audience.members.flatMap((userId) => this.ctx.getWebSockets(memberTag(userId)))
          : this.ctx.getWebSockets(audience === ADMINS ? ADMINS : MEMBERS)
      const frame = JSON.stringify(event)
      let listeners = 0
      for (const ws of sockets) {
        try {
          ws.send(frame)
          listeners += 1
        } catch {
          // The browser went away; its close event cleans up.
        }
      }
      return Response.json({ listeners })
    }

    return new Response('Not found', { status: 404 })
  }

  /** Browsers only listen; anything they send other than the keep-alive is ignored. */
  async webSocketMessage(): Promise<void> {}

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason)
    } catch {
      // Already closed.
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'WebSocket error')
    } catch {
      // Already closed.
    }
  }
}
