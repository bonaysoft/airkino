import { createServer, type IncomingMessage, type RequestListener, type Server } from 'node:http'
import type { Duplex } from 'node:stream'

export type UpgradeListener = (request: IncomingMessage, socket: Duplex, head: Buffer) => void

export interface HeldPort {
  port: number
  lend(request: RequestListener, upgrade?: UpgradeListener): () => Promise<void>
  close(): Promise<void>
}

const idle: RequestListener = (_request, response) => {
  response.writeHead(503)
  response.end()
}

export async function holdPort(): Promise<HeldPort> {
  let onRequest = idle
  let onUpgrade: UpgradeListener | undefined
  const sockets = new Set<Duplex>()
  const server: Server = createServer((request, response) => onRequest(request, response))
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('upgrade', (request, socket, head) => (onUpgrade ? onUpgrade(request, socket, head) : socket.destroy()))
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, done)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not hold an E2E port.')
  const dropConnections = () => {
    for (const socket of sockets) socket.destroy()
  }
  return {
    port: address.port,
    lend(request, upgrade) {
      onRequest = request
      onUpgrade = upgrade
      return async () => {
        onRequest = idle
        onUpgrade = undefined
        dropConnections()
      }
    },
    close: () =>
      new Promise((done) => {
        dropConnections()
        server.close(() => done())
      }),
  }
}
