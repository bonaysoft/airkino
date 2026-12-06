import { zValidator } from '@hono/zod-validator'
import { ResourceNotFoundError } from '@server/kernel/errors'
import { problem } from '@server/kernel/http'
import { credentialsSecret } from '@server/modules/storage'
import { PLAYER_KINDS } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { PlayTitle } from '../ports'
import { listContinueWatching } from '../usecases/home'
import {
  getPlayback,
  getPlayerPreferences,
  getSeriesPlayback,
  listFileSubtitles,
  readSubtitleAsWebVtt,
  reportPlayback,
  setPlayerPreferences,
} from '../usecases/playback'
import type { LibraryEnv } from './env'
import { libraryFileId } from './schemas'

const titleParamsSchema = z.object({ tmdbId: z.coerce.number().int().positive() })
const episodeParamsSchema = z.object({
  tmdbId: z.coerce.number().int().positive(),
  seasonNumber: z.coerce.number().int().min(0).max(1000),
  episodeNumber: z.coerce.number().int().min(0).max(10000),
})
const reportSchema = z
  .object({
    positionSeconds: z.number().min(0).max(1_000_000),
    durationSeconds: z.number().min(0).max(1_000_000).nullable(),
    stopped: z.boolean(),
  })
  .strict()
const fileParamsSchema = z.object({ fileId: libraryFileId })
const subtitleParamsSchema = z.object({ subtitleId: z.string().min(1).max(200) })
const continueWatchingQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(40).default(12),
    language: z.string().trim().min(2).optional(),
  })
  .strict()
const preferencesSchema = z.object({ defaultPlayer: z.enum(PLAYER_KINDS) }).strict()

/** The web player's play state (shared with Jellyfin clients), subtitles and player preference. */
export function registerPlaybackRoutes(routes: Hono<LibraryEnv>) {
  const read = async (c: Context<LibraryEnv>, title: PlayTitle) => {
    const state = await getPlayback(c.get('deps'), c.get('principal').userId, title)
    c.header('Cache-Control', 'private, no-store')
    return c.json(state)
  }
  const report = async (c: Context<LibraryEnv>, title: PlayTitle, body: z.infer<typeof reportSchema>) => {
    const result = await reportPlayback(c.get('deps'), c.get('principal').userId, title, body)
    return c.json(result)
  }

  routes.get('/playback/continue-watching', zValidator('query', continueWatchingQuerySchema), async (c) => {
    const { limit } = c.req.valid('query')
    const items = await listContinueWatching(c.get('deps'), c.get('principal').userId, limit)
    c.header('Cache-Control', 'private, no-store')
    return c.json(items)
  })
  routes.get('/playback/movies/:tmdbId', zValidator('param', titleParamsSchema), (c) =>
    read(c, { kind: 'movie', ...c.req.valid('param') }),
  )
  routes.put(
    '/playback/movies/:tmdbId',
    zValidator('param', titleParamsSchema),
    zValidator('json', reportSchema),
    (c) => report(c, { kind: 'movie', ...c.req.valid('param') }, c.req.valid('json')),
  )
  routes.get('/playback/series/:tmdbId', zValidator('param', titleParamsSchema), async (c) => {
    const state = await getSeriesPlayback(c.get('deps'), c.get('principal').userId, c.req.valid('param').tmdbId)
    c.header('Cache-Control', 'private, no-store')
    return c.json(state)
  })
  routes.get(
    '/playback/series/:tmdbId/seasons/:seasonNumber/episodes/:episodeNumber',
    zValidator('param', episodeParamsSchema),
    (c) => read(c, { kind: 'episode', ...c.req.valid('param') }),
  )
  routes.put(
    '/playback/series/:tmdbId/seasons/:seasonNumber/episodes/:episodeNumber',
    zValidator('param', episodeParamsSchema),
    zValidator('json', reportSchema),
    (c) => report(c, { kind: 'episode', ...c.req.valid('param') }, c.req.valid('json')),
  )

  routes.get('/media-files/:fileId/subtitles', async (c) => {
    const params = fileParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 404, 'not-found', 'File not found')
    const api = `${new URL(c.req.url).origin}/api`
    try {
      const items = await listFileSubtitles(
        c.get('deps'),
        params.data.fileId,
        (subtitleId) => `${api}/subtitles/${encodeURIComponent(subtitleId)}/vtt`,
      )
      c.header('Cache-Control', 'private, no-store')
      return c.json({ items })
    } catch (error) {
      if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', error.message)
      throw error
    }
  })

  routes.get('/subtitles/:subtitleId/vtt', zValidator('param', subtitleParamsSchema), async (c) => {
    try {
      const vtt = await readSubtitleAsWebVtt(c.get('deps'), credentialsSecret(c), c.req.valid('param').subtitleId)
      return c.body(vtt, 200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=3600' })
    } catch (error) {
      if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', error.message)
      throw error
    }
  })

  routes.get('/me/player-preferences', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getPlayerPreferences(c.get('deps'), c.get('principal').userId))
  })
  routes.put('/me/player-preferences', zValidator('json', preferencesSchema), async (c) =>
    c.json(await setPlayerPreferences(c.get('deps'), c.get('principal').userId, c.req.valid('json'))),
  )
}
