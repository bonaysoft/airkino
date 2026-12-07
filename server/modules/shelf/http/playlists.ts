import { zValidator } from '@hono/zod-validator'
import { requireMergePatch } from '@server/kernel/http'
import type { Hono } from 'hono'
import { z } from 'zod'
import {
  addPlaylistTitles,
  createPlaylist,
  deletePlaylist,
  getPlaylist,
  listPlaylists,
  movePlaylistEntry,
  removePlaylistEntry,
} from '../usecases/playlists'
import type { ShelfEnv } from './env'

const tmdbId = z.number().int().positive()
const playlistTitleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('movie'), tmdbId }).strict(),
  z.object({ kind: z.literal('tv'), tmdbId }).strict(),
  z
    .object({
      kind: z.literal('episode'),
      tmdbId,
      seasonNumber: z.number().int().min(0),
      episodeNumber: z.number().int().min(0),
    })
    .strict(),
])
const playlistInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    titles: z.array(playlistTitleSchema).max(20).default([]),
  })
  .strict()
const playlistTitlesSchema = z.object({ titles: z.array(playlistTitleSchema).min(1).max(20) }).strict()
const playlistParamsSchema = z.object({ playlistId: z.string().trim().min(1).max(200) })
const entryParamsSchema = playlistParamsSchema.extend({ entryId: z.string().trim().min(1).max(200) })
const entryPatchSchema = z.object({ position: z.number().int().min(0) }).strict()

export function registerPlaylistRoutes(routes: Hono<ShelfEnv>) {
  routes.get('/playlists', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await listPlaylists(c.get('deps'), c.get('user').id))
  })

  routes.post('/playlists', zValidator('json', playlistInputSchema), async (c) => {
    const playlist = await createPlaylist(c.get('deps'), c.get('user').id, c.req.valid('json'))
    c.header('Location', `/api/playlists/${playlist.id}`)
    return c.json(playlist, 201)
  })

  routes.get('/playlists/:playlistId', zValidator('param', playlistParamsSchema), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getPlaylist(c.get('deps'), c.get('user').id, c.req.valid('param').playlistId))
  })

  routes.delete('/playlists/:playlistId', zValidator('param', playlistParamsSchema), async (c) => {
    await deletePlaylist(c.get('deps'), c.get('user').id, c.req.valid('param').playlistId)
    return c.body(null, 204)
  })

  routes.post(
    '/playlists/:playlistId/entries',
    zValidator('param', playlistParamsSchema),
    zValidator('json', playlistTitlesSchema),
    async (c) => {
      const { playlistId } = c.req.valid('param')
      const playlist = await addPlaylistTitles(c.get('deps'), c.get('user').id, playlistId, c.req.valid('json').titles)
      c.header('Location', new URL(`/api/playlists/${playlistId}`, c.req.url).toString())
      return c.json(playlist, 201)
    },
  )

  routes.patch(
    '/playlists/:playlistId/entries/:entryId',
    zValidator('param', entryParamsSchema),
    zValidator('json', entryPatchSchema),
    async (c) => {
      const unsupported = requireMergePatch(c)
      if (unsupported) return unsupported
      const { playlistId, entryId } = c.req.valid('param')
      return c.json(
        await movePlaylistEntry(c.get('deps'), c.get('user').id, playlistId, entryId, c.req.valid('json').position),
      )
    },
  )

  routes.delete('/playlists/:playlistId/entries/:entryId', zValidator('param', entryParamsSchema), async (c) => {
    const { playlistId, entryId } = c.req.valid('param')
    await removePlaylistEntry(c.get('deps'), c.get('user').id, playlistId, entryId)
    return c.body(null, 204)
  })
}
