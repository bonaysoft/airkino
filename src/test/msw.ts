import { ws } from 'msw'
import { setupServer } from 'msw/node'

const live = ws.link('ws://localhost:3000/api/live')
type LiveConnection = Parameters<Parameters<typeof live.addEventListener<'connection'>>[1]>[0]

let liveOpen = false

export function openLive(onConnection: (connection: LiveConnection) => void) {
  liveOpen = true
  return live.addEventListener('connection', onConnection)
}

export function resetLive() {
  liveOpen = false
}

export const server = setupServer(
  live.addEventListener('connection', ({ client }) => {
    if (!liveOpen) client.close(1011, 'down')
  }),
)
