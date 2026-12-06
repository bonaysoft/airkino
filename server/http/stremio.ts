import { stremioManifest } from '@server/domain/stremio'
import { problem } from '@server/kernel/http'
import { credentialsSecret, respondWithStream, streamError } from '@server/modules/acquisition'
import { playTicketSecret } from '@server/modules/library'
import { InvalidStremioTicketError, verifyStremioTicket } from '@server/security/stremio-ticket'
import {
  authenticateStremioToken,
  getStremioToken,
  LiveStreamLimitError,
  listStremioStreams,
  openCachedFile,
  openLiveStream,
  resetStremioToken,
  StreamQueuedError,
  StremioFileNotFoundError,
} from '@server/usecases/stremio'
import type { StremioAddonInstall } from '@shared/types'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import type { AppEnv } from './context'

const ADDON_VERSION = '1.0.0'

/** Stremio reads the addon from any origin, including its web app. */
export const stremioCorsMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Max-Age': '86400',
      },
    })
  }
  await next()
  c.res.headers.set('Access-Control-Allow-Origin', '*')
  c.res.headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type')
}

/** The addon Stremio installs, at /stremio/{userToken}/…; the token in the path is the user's credential. */
export function registerStremioAddonRoutes(routes: Hono<AppEnv>) {
  routes.get('/:userToken/manifest.json', async (c) => {
    const userId = await authenticateStremioToken(c.get('deps'), c.req.param('userToken'))
    if (!userId) return rejected(c)
    c.header('Cache-Control', 'private, max-age=3600')
    return c.json(stremioManifest(ADDON_VERSION))
  })

  routes.get('/:userToken/stream/:type/:id{.+\\.json}', async (c) => {
    const token = c.req.param('userToken')
    const userId = await authenticateStremioToken(c.get('deps'), token)
    if (!userId) return rejected(c)
    const base = `${new URL(c.req.url).origin}/stremio/${token}`
    const streams = await listStremioStreams(c.get('deps'), ticketSecret(c), {
      userId,
      type: c.req.param('type'),
      id: decodeURIComponent(c.req.param('id').replace(/\.json$/, '')),
      links: { play: `${base}/play`, live: `${base}/live` },
    })
    c.header('Cache-Control', 'private, no-store')
    return c.json({ streams })
  })

  routes.get('/:userToken/play/:ticket', async (c) => {
    const userId = await authenticateStremioToken(c.get('deps'), c.req.param('userToken'))
    if (!userId) return rejected(c)
    const ticket = await readTicket(c, userId, 'play')
    if (ticket instanceof Response) return ticket
    try {
      const stream = await openCachedFile(c.get('deps'), credentialsSecret(c), ticket, {
        range: c.req.header('Range'),
        method: c.req.method === 'HEAD' ? 'HEAD' : 'GET',
      })
      return respondWithStream(c, stream)
    } catch (error) {
      return streamError(c, error)
    }
  })

  routes.get('/:userToken/live/:ticket', async (c) => {
    const userId = await authenticateStremioToken(c.get('deps'), c.req.param('userToken'))
    if (!userId) return rejected(c)
    const ticket = await readTicket(c, userId, 'live')
    if (ticket instanceof Response) return ticket
    try {
      const stream = await openLiveStream(c.get('deps'), c.env, credentialsSecret(c), {
        ticket,
        range: c.req.header('Range'),
        method: c.req.method === 'HEAD' ? 'HEAD' : 'GET',
        limit: c.env.settings.stremioLiveStreamLimit,
      })
      return respondWithStream(c, stream)
    } catch (error) {
      if (error instanceof LiveStreamLimitError) {
        return problem(c, 429, 'stream-limit-reached', 'Too many streams are downloading', error.message)
      }
      if (error instanceof StreamQueuedError) {
        c.header('Retry-After', String(error.retryAfterSeconds))
        return problem(c, 503, 'stream-queued', 'The stream waits for a downloader', error.message, {
          retryAfterSeconds: error.retryAfterSeconds,
        })
      }
      if (error instanceof StremioFileNotFoundError) return problem(c, 404, 'not-found', error.message)
      return streamError(c, error)
    }
  })
}

/** The signed-in user's install link, under /api. */
export function registerStremioSettingsRoutes(routes: Hono<AppEnv>) {
  routes.get('/stremio-addon', async (c) => {
    const token = await getStremioToken(c.get('deps'), credentialsSecret(c), c.get('principal').userId)
    c.header('Cache-Control', 'private, no-store')
    return c.json(install(c, token))
  })

  routes.post('/stremio-addon/tokens', async (c) => {
    const token = await resetStremioToken(c.get('deps'), credentialsSecret(c), c.get('principal').userId)
    c.header('Cache-Control', 'private, no-store')
    c.header('Location', new URL('/api/stremio-addon', c.req.url).toString())
    return c.json(install(c, token), 201)
  })
}

function install(c: Context<AppEnv>, token: string): StremioAddonInstall {
  const url = new URL(`/stremio/${token}/manifest.json`, c.req.url)
  return { manifestUrl: url.toString(), installUrl: `stremio://${url.host}${url.pathname}` }
}

async function readTicket<K extends 'play' | 'live'>(c: Context<AppEnv>, userId: string, kind: K) {
  try {
    const ticket = await verifyStremioTicket(ticketSecret(c), c.req.param('ticket') ?? '')
    if (ticket.kind !== kind || ticket.userId !== userId) throw new InvalidStremioTicketError()
    return ticket as Extract<typeof ticket, { kind: K }>
  } catch (error) {
    if (error instanceof InvalidStremioTicketError) return problem(c, 404, 'not-found', error.message)
    throw error
  }
}

function rejected(c: Context<AppEnv>): Response {
  return problem(c, 401, 'invalid-stremio-token', 'The Stremio link is invalid or has been reset')
}

function ticketSecret(c: Context<AppEnv>): string {
  return playTicketSecret(c)
}
