import { ws } from 'msw'
import { setupServer } from 'msw/node'

/** The browser's live connection. */
const live = ws.link('ws://localhost:3000/api/live')
type LiveConnection = Parameters<Parameters<typeof live.addEventListener<'connection'>>[1]>[0]

let liveOpen = false

/** Keeps the live connection open for this test and hands each one to `onConnection`; pass it to `server.use`. */
export function openLive(onConnection: (connection: LiveConnection) => void) {
  liveOpen = true
  return live.addEventListener('connection', onConnection)
}

/** Closes the live connection again for the next test. */
export function resetLive() {
  liveOpen = false
}

// Per-test handlers are registered with server.use(...). The base server starts with only the
// live connection, closed at once unless a test opens it, so pages fall back to polling; any
// unhandled request fails loudly (onUnhandledRequest: 'error').
export const server = setupServer(
  live.addEventListener('connection', ({ client }) => {
    if (!liveOpen) client.close(1011, 'down')
  }),
)
