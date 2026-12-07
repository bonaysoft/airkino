import type { LiveAudience } from '@server/modules/platform'
import type { LiveEvent } from '@shared/types/platform'
import { closeUnlessClosed, sendUnlessGone } from './sockets'

const MEMBERS = 'members'
const ADMINS = 'admins'
const memberTag = (userId: string) => `member:${userId}`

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
        if (sendUnlessGone(ws, frame)) listeners += 1
      }
      return Response.json({ listeners })
    }

    return new Response('Not found', { status: 404 })
  }

  async webSocketMessage(): Promise<void> {}

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    closeUnlessClosed(ws, code, reason)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    closeUnlessClosed(ws, 1011, 'WebSocket error')
  }
}
