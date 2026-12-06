import { issueStremioTicket } from '@server/modules/library/usecases/stremio-ticket'
import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { DiscoveryEnv } from './env'
import { registerStremioAddonRoutes } from './stremio'

vi.mock('../usecases/stremio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../usecases/stremio')>()
  return {
    ...actual,
    authenticateStremioToken: async () => 'user-1',
    openLiveStream: async () => {
      throw new actual.StreamQueuedError()
    },
  }
})

const secret = '0123456789abcdef0123456789abcdef'

describe('the Stremio live stream route', () => {
  it('answers a stream still waiting for a node as queued, with when to retry [spec: stremio/queued-stream]', async () => {
    const app = new Hono<DiscoveryEnv>()
    app.use('*', async (c, next) => {
      c.set('deps', {} as DiscoveryEnv['Variables']['deps'])
      await next()
    })
    registerStremioAddonRoutes(app)
    const ticket = await issueStremioTicket(secret, {
      kind: 'live',
      userId: 'user-1',
      magnet: `magnet:?xt=urn:btih:${'a'.repeat(40)}`,
      infoHash: 'a'.repeat(40),
      mediaKey: 'tmdb:movie:45745',
      title: 'Sintel 2010',
      season: null,
      episode: null,
    })
    const response = await app.request(`/token/live/${ticket}`, {}, {
      PUBLIC_APP_ORIGIN: 'https://airkino.test',
      downloadResourceRefSecret: secret,
      connectorCredentialsSecret: secret,
      settings: { stremioLiveStreamLimit: 2 },
    } as unknown as DiscoveryEnv['Bindings'])
    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('10')
    expect(response.headers.get('Content-Type')).toContain('application/problem+json')
    expect(await response.json()).toMatchObject({
      type: 'https://airkino.test/problems/stream-queued',
      title: 'The stream waits for a downloader',
      status: 503,
      retryAfterSeconds: 10,
    })
  })
})
