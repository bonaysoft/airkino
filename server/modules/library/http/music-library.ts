import { zValidator } from '@hono/zod-validator'
import { problem } from '@server/kernel/http'
import { archivedFileError, credentialsSecret, respondWithArchivedFile } from '@server/modules/storage'
import { parseMusicBrainzMediaKey } from '@shared/media-key'
import type { Hono } from 'hono'
import { z } from 'zod'
import {
  getLibraryAlbum,
  listLibraryAlbums,
  listLibraryArtists,
  listLibraryTracks,
  type MusicLibraryLinks,
  openLibraryTrack,
} from '../usecases/music-files'
import { removeFavoriteSong, setFavoriteSong } from '../usecases/song-lists'
import type { LibraryEnv } from './env'
import { libraryFileId, mediaKeyParamsSchema } from './schemas'

const favoriteTrackSchema = z.object({
  track: z.object({
    provider: z.string().trim().min(1),
    externalId: z.string().trim().min(1),
    mediaKey: z.string().trim().min(1),
    title: z.string().trim().min(1),
    artists: z.array(z.string()),
    release: z
      .object({
        id: z.string().trim().min(1),
        provider: z.string().trim().min(1),
        externalId: z.string().trim().min(1),
        title: z.string().trim().min(1),
        artists: z.array(z.string()),
        releaseDate: z.string().nullable(),
        releaseType: z.enum([
          'album',
          'single',
          'ep',
          'compilation',
          'soundtrack',
          'live',
          'broadcast',
          'other',
          'unknown',
        ]),
        providerReleaseType: z.string().nullable(),
        coverUrl: z.string().url().nullable(),
        discNumber: z.number().int().positive().nullable(),
        trackNumber: z.number().int().positive().nullable(),
      })
      .nullable(),
    coverUrl: z.string().url().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    isrcs: z.array(z.string()),
  }),
})

const albumKeyParamsSchema = z.object({
  mediaKey: z
    .string()
    .trim()
    .refine(
      (value) => parseMusicBrainzMediaKey(value)?.resourceType === 'release-group',
      'An album identifier is required',
    ),
})
const trackParamsSchema = z.object({ trackId: libraryFileId })

export function musicLibraryLinks(c: { req: { url: string } }): MusicLibraryLinks {
  const api = `${new URL(c.req.url).origin}/api`
  return { trackStream: (trackId) => `${api}/music-library/tracks/${trackId}/stream` }
}

/** Music → Library: the albums, artists and tracks the drive holds, and playing a track. */
function registerMusicIndexRoutes(routes: Hono<LibraryEnv>) {
  routes.get('/music-library/albums', async (c) => c.json({ items: await listLibraryAlbums(c.get('deps')) }))
  routes.get('/music-library/artists', async (c) => c.json({ items: await listLibraryArtists(c.get('deps')) }))
  routes.get('/music-library/tracks', async (c) =>
    c.json({ items: await listLibraryTracks(c.get('deps'), musicLibraryLinks(c)) }),
  )
  routes.get('/music-library/albums/:mediaKey', zValidator('param', albumKeyParamsSchema), async (c) => {
    const album = await getLibraryAlbum(c.get('deps'), c.req.valid('param').mediaKey, musicLibraryLinks(c))
    return album ? c.json(album) : problem(c, 404, 'not-found', 'The library holds none of this album')
  })
  routes.on(['GET', 'HEAD'], '/music-library/tracks/:trackId/stream', async (c) => {
    const params = trackParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 404, 'not-found', 'Track not found')
    try {
      const stream = await openLibraryTrack(c.get('deps'), credentialsSecret(c), {
        trackId: params.data.trackId,
        range: c.req.header('Range'),
        method: c.req.method === 'HEAD' ? 'HEAD' : 'GET',
      })
      return respondWithArchivedFile(c, stream)
    } catch (error) {
      return archivedFileError(c, error)
    }
  })
}

export function registerMusicLibraryRoutes(routes: Hono<LibraryEnv>) {
  registerMusicIndexRoutes(routes)
  routes.put(
    '/library/music/favorites/tracks/:mediaKey',
    zValidator('param', mediaKeyParamsSchema),
    zValidator('json', favoriteTrackSchema),
    async (c) => {
      const input = c.req.valid('json')
      if (input.track.mediaKey !== c.req.valid('param').mediaKey)
        return c.json({ error: 'Track identity does not match the resource URI.' }, 422)
      await setFavoriteSong(c.get('deps'), c.get('user').id, input.track, true)
      return c.body(null, 204)
    },
  )

  routes.delete('/library/music/favorites/tracks/:mediaKey', zValidator('param', mediaKeyParamsSchema), async (c) => {
    await removeFavoriteSong(c.get('deps'), c.get('user').id, c.req.valid('param').mediaKey)
    return c.body(null, 204)
  })
}
