// Serves the cloud test double over HTTP on a local port, for the e2e specs and `serve.ts`.
import { createServer } from 'node:http'
import { createFakeCloud, type FakeCloud } from './cloud'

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
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, () =>
      resolve({
        cloud,
        close: () => new Promise((done) => server.close(() => done())),
      }),
    )
  })
}
