import { zValidator } from '@hono/zod-validator'
import { problem } from '@server/kernel/http'
import {
  getLibraryAlbum,
  listLibraryAlbums,
  listLibraryArtists,
  listLibraryTracks,
  type MusicLibraryLinks,
  openLibraryTrack,
} from '@server/usecases/music-files'
import {
  getFavoriteSongs,
  getMusicCollection,
  listMusicCollections,
  removeFavoriteSong,
  removeMusicCollection,
  saveMusicAlbum,
  setFavoriteSong,
} from '@server/usecases/music-library'
import { readMusicPageState } from '@server/usecases/music-page-state'
import {
  disablePlaylistRequests,
  enablePlaylistRequests,
  PlaylistRequestsError,
} from '@server/usecases/playlist-requests'
import { parseMusicBrainzArtistKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { mediaKeyParamsSchema } from './books'
import type { AppEnv } from './context'
import { credentialsSecret, respondWithStream, streamError } from './download-streams'
import { libraryFileId } from './protocol'
import { requestRepresentation } from './requests'
import { idParamsSchema } from './schemas'

const collectionQuerySchema = z.object({
  kind: z.enum(['playlist', 'album']),
})

const albumSchema = z.object({
  mediaKey: z.string().trim().min(1),
})

// Automatic requests take no settings: matched songs are requested as the member (ADR 0022).
const playlistRequestsSchema = z.object({}).strict()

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

function libraryLinks(c: Context<AppEnv>): MusicLibraryLinks {
  const api = `${new URL(c.req.url).origin}/api`
  return { trackStream: (trackId) => `${api}/music-library/tracks/${trackId}/stream` }
}

/** Music → Library: the albums, artists and tracks the drive holds, and playing a track. */
function registerMusicIndexRoutes(routes: Hono<AppEnv>) {
  routes.get('/music-library/albums', async (c) => c.json({ items: await listLibraryAlbums(c.get('deps')) }))
  routes.get('/music-library/artists', async (c) => c.json({ items: await listLibraryArtists(c.get('deps')) }))
  routes.get('/music-library/tracks', async (c) =>
    c.json({ items: await listLibraryTracks(c.get('deps'), libraryLinks(c)) }),
  )
  routes.get('/music-library/albums/:mediaKey', zValidator('param', albumKeyParamsSchema), async (c) => {
    const album = await getLibraryAlbum(c.get('deps'), c.req.valid('param').mediaKey, libraryLinks(c))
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
      return respondWithStream(c, stream)
    } catch (error) {
      return streamError(c, error)
    }
  })
}

export function registerMusicLibraryRoutes(routes: Hono<AppEnv>) {
  registerMusicIndexRoutes(routes)
  const musicKey = z.string().refine((key) => Boolean(parseMusicBrainzMediaKey(key) || parseMusicBrainzArtistKey(key)))
  routes.get(
    '/music-library/page-state/:mediaKey',
    zValidator('param', z.object({ mediaKey: musicKey })),
    zValidator('query', z.object({ requestedKey: musicKey.optional(), artistKey: musicKey.optional() })),
    async (c) => {
      const { requestedKey, artistKey } = c.req.valid('query')
      const { request, albumRequests, ...state } = await readMusicPageState(
        c.get('deps'),
        c.get('user').id,
        c.req.valid('param').mediaKey,
        requestedKey,
        artistKey,
        libraryLinks(c),
      )
      return c.json({
        ...state,
        request: request ? requestRepresentation(c, request, true) : null,
        albumRequests: albumRequests.map((item) => requestRepresentation(c, item, true)),
      })
    },
  )
  routes.get('/library/music/collections', zValidator('query', collectionQuerySchema), async (c) => {
    const items = await listMusicCollections(c.get('deps'), c.get('user').id, c.req.valid('query').kind)
    return c.json({ items })
  })

  routes.get('/library/music/collections/:id', zValidator('param', idParamsSchema), async (c) => {
    const item = await getMusicCollection(c.get('deps'), c.get('user').id, c.req.valid('param').id)
    if (!item) return c.json({ error: 'Music collection not found.' }, 404)
    return c.json(item)
  })

  routes.put(
    '/library/music/collections/:id/automatic-requests',
    zValidator('param', idParamsSchema),
    zValidator('json', playlistRequestsSchema),
    async (c) => {
      try {
        const item = await enablePlaylistRequests(c.get('deps'), c.get('user').id, c.req.valid('param').id)
        return c.json(item, 202)
      } catch (error) {
        const status = error instanceof PlaylistRequestsError ? error.status : 500
        return c.json({ error: error instanceof Error ? error.message : 'Automatic requests failed.' }, status)
      }
    },
  )

  routes.delete('/library/music/collections/:id/automatic-requests', zValidator('param', idParamsSchema), async (c) => {
    try {
      const item = await disablePlaylistRequests(c.get('deps'), c.get('user').id, c.req.valid('param').id)
      return c.json(item)
    } catch (error) {
      const status = error instanceof PlaylistRequestsError ? error.status : 500
      return c.json({ error: error instanceof Error ? error.message : 'Automatic requests failed.' }, status)
    }
  })

  routes.delete('/library/music/collections/:id', zValidator('param', idParamsSchema), async (c) => {
    const { id } = c.req.valid('param')
    const deleted = await removeMusicCollection(c.get('deps'), c.get('user').id, id)
    if (!deleted) return c.json({ error: 'Music collection not found.' }, 404)
    return c.json({ id })
  })

  routes.post('/library/music/albums', zValidator('json', albumSchema), async (c) => {
    const item = await saveMusicAlbum(c.get('deps'), c.get('user').id, c.req.valid('json').mediaKey)
    c.header('Location', `/api/library/music/collections/${item.id}`)
    return c.json(item, 201)
  })

  routes.get('/library/music/favorites', async (c) => {
    const item = await getFavoriteSongs(c.get('deps'), c.get('user').id)
    if (!item) return c.json({ error: 'Favorite music collection not found.' }, 404)
    return c.json(item)
  })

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
