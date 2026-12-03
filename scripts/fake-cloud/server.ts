// Serves the cloud test double over HTTP on a local port, for the e2e specs and `serve.ts`, and
// the hosted nodes' channel as a WebSocket at `/v1/hosted-download/nodes/session`.
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import { createFakeCloud, type FakeCloud } from './cloud'

const NODE_SESSION_PATH = '/v1/hosted-download/nodes/session'

export interface FakeCloudServer {
  cloud: FakeCloud
  close(): Promise<void>
}

export function startFakeCloudServer(port: number, log = false): Promise<FakeCloudServer> {
  const origin = `http://localhost:${port}`
  const cloud = createFakeCloud({ origin })
  const server = createServer(async (incoming, outgoing) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(chunk as Buffer)
    const headers = new Headers()
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (typeof value === 'string') headers.set(name, value)
    }
    const request = new Request(new URL(incoming.url ?? '/', origin), {
      method: incoming.method,
      headers,
      body: incoming.method === 'GET' || incoming.method === 'HEAD' ? undefined : Buffer.concat(chunks),
    })
    const response = await cloud.handle(request)
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    outgoing.end(Buffer.from(await response.arrayBuffer()))
    if (log) console.log(`${request.method} ${new URL(request.url).pathname} -> ${response.status}`)
  })
  // A node is known by its bearer token, which the double takes as the node's id.
  const sockets = new WebSocketServer({ noServer: true })
  server.on('upgrade', (incoming, socket, head) => {
    const token = /^Bearer\s+(.+)$/iu.exec(incoming.headers.authorization ?? '')?.[1]
    if (new URL(incoming.url ?? '/', origin).pathname !== NODE_SESSION_PATH || !token) {
      socket.destroy()
      return
    }
    sockets.handleUpgrade(incoming, socket, head, (ws) => {
      const channel = cloud.connectNode(token, (frame) => ws.send(JSON.stringify(frame)))
      ws.on('message', (data) => {
        try {
          channel.receive(JSON.parse(data.toString()))
        } catch {
          // Not a frame of the channel.
        }
      })
      ws.on('close', () => channel.close())
      if (log) console.log(`node ${token} connected`)
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, () =>
      resolve({
        cloud,
        close: () =>
          new Promise((done) => {
            for (const client of sockets.clients) client.terminate()
            sockets.close()
            server.close(() => done())
          }),
      }),
    )
  })
}
