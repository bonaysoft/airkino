import { zValidator } from '@hono/zod-validator'
import { problem } from '@server/kernel/http'
import { resolveMusicTargets } from '@server/usecases/media-sources'
import { getMusicArtistPage } from '@server/usecases/music-artist'
import { readMusicAlbum, readMusicRecording, readRelatedMusicAlbums } from '@server/usecases/music-detail'
import { musicSearch } from '@server/usecases/music-search'
import { getMusicSourceItem } from '@server/usecases/music-source-items'
import { MusicProviderError } from '@server/usecases/ports'
import { buildMusicBrainzMediaKey, parseMusicBrainzArtistKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import { isMusicSourceId } from '@shared/music-source'
import type { CatalogAlbum, CatalogAlbumEdition, MusicAlbumDetails, MusicAlbumOverview } from '@shared/types'
import { MUSIC_ID_SOURCES, MUSIC_ID_TYPES } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { catalogHref, catalogItem, catalogPage } from './catalog-representations'
import type { AppEnv } from './context'
import { pageRepresentation, setPageLinks } from './protocol'

const paging = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(60).default(20),
})
const musicSearchText = z.string().trim().min(1).max(256)
const albumQuery = paging
  .extend({
    pageSize: z.coerce.number().int().min(1).max(25).default(20),
    q: musicSearchText.optional(),
    artist: musicSearchText.optional(),
    title: musicSearchText.optional(),
    genre: z.enum(['rock', 'jazz', 'electronic', 'hip-hop', 'classical', 'pop', 'metal']).optional(),
    releaseType: z.enum(['album', 'ep', 'single']).default('album'),
    year: z
      .string()
      .regex(/^(19|20)\d{2}$/)
      .optional(),
  })
  .strict()
  .refine(
    (value) => value.q || value.artist || value.title || value.genre || value.year,
    'At least one album search field is required',
  )
const keySchema = (type: 'release-group' | 'release' | 'recording') =>
  z
    .string()
    .trim()
    .refine((value) => parseMusicBrainzMediaKey(value)?.resourceType === type, `A ${type} identifier is required`)
const albumParams = z.object({ mediaKey: keySchema('release-group') })
/** `link` leaves the preferred edition out and links to it, so the album is one MusicBrainz read. */
const albumView = z.object({
  edition: z.enum(['embed', 'link']).default('embed'),
  include: z.literal('artist-albums').optional(),
})
const editionParams = z.object({ mediaKey: keySchema('release') })
const discParams = editionParams.extend({ discNumber: z.coerce.number().int().positive() })
const trackParams = discParams.extend({ trackNumber: z.coerce.number().int().positive() })

const nameQuery = z.object({ q: z.string().trim().min(1).max(200) })
const sourceItemParams = z
  .object({ source: z.enum(MUSIC_ID_SOURCES), type: z.enum(MUSIC_ID_TYPES), id: z.string() })
  .refine((value) => isMusicSourceId(value.source, value.id), {
    message: 'Not an id of this music service',
    path: ['id'],
  })

export function registerMusicRoutes(routes: Hono<AppEnv>) {
  routes.get('/artists', zValidator('query', nameQuery), async (c) => {
    try {
      const deps = c.get('deps')
      return c.json(await musicSearch(deps).artists(c.req.valid('query').q))
    } catch (error) {
      return musicProviderErrorResponse(c, error)
    }
  })

  routes.get('/songs', zValidator('query', nameQuery), async (c) => {
    try {
      const deps = c.get('deps')
      return c.json(await musicSearch(deps).songs(c.req.valid('query').q))
    } catch (error) {
      return musicProviderErrorResponse(c, error)
    }
  })

  routes.get(
    '/albums',
    zValidator('query', albumQuery, (result, c) => {
      if (
        !result.success &&
        result.error.issues.some((issue) => issue.code === 'too_big' && issue.origin === 'string')
      ) {
        return c.json({ error: 'Album search text must be at most 256 characters' }, 400)
      }
    }),
    async (c) => {
      try {
        const input = c.req.valid('query')
        const deps = c.get('deps')
        const page = await musicSearch(deps).albums(input)
        return c.json({ ...catalogPage(c, page, input.pageSize), degraded: page.degraded })
      } catch (error) {
        return musicProviderErrorResponse(c, error)
      }
    },
  )

  routes.get('/albums/:mediaKey', zValidator('param', albumParams), zValidator('query', albumView), async (c) => {
    try {
      if (c.req.valid('query').edition === 'link') {
        const album = await c
          .get('deps')
          .musicProvider.album(await resolveMusicTargets(c.get('deps')), c.req.valid('param').mediaKey)
        return c.json(albumOverviewRepresentation(c, album))
      }
      const mediaKey = c.req.valid('param').mediaKey
      const item = await readMusicAlbum(c.get('deps'), mediaKey)
      return c.json(await albumWithRelated(c, item, mediaKey, c.req.valid('query').include))
    } catch (error) {
      return musicProviderErrorResponse(c, error)
    }
  })

  routes.get('/albums/:mediaKey/editions', zValidator('param', albumParams), zValidator('query', paging), async (c) => {
    try {
      const { page, pageSize } = c.req.valid('query')
      const albumKey = c.req.valid('param').mediaKey
      const result = await c
        .get('deps')
        .musicProvider.editions(await resolveMusicTargets(c.get('deps')), albumKey, page, pageSize)
      setPageLinks(c, { page, pageSize }, result.totalResults)
      return c.json(
        pageRepresentation(
          result.results.map((edition) => ({
            ...edition,
            links: {
              self: catalogHref(c, `/album-editions/${encodeURIComponent(edition.mediaKey)}`),
              album: catalogHref(c, `/albums/${encodeURIComponent(albumKey)}`),
            },
          })),
          page,
          pageSize,
          result.totalResults,
          result.totalPages,
        ),
      )
    } catch (error) {
      return musicProviderErrorResponse(c, error)
    }
  })

  routes.get(
    '/album-editions/:mediaKey',
    zValidator('param', editionParams),
    zValidator('query', albumView),
    async (c) => {
      try {
        const mediaKey = c.req.valid('param').mediaKey
        const item = await readMusicAlbum(c.get('deps'), mediaKey)
        return c.json(await albumWithRelated(c, item, mediaKey, c.req.valid('query').include))
      } catch (error) {
        return musicProviderErrorResponse(c, error)
      }
    },
  )

  routes.get('/album-editions/:mediaKey/discs', zValidator('param', editionParams), async (c) => {
    try {
      const key = c.req.valid('param').mediaKey
      const item = await c.get('deps').musicProvider.details(await resolveMusicTargets(c.get('deps')), key)
      return c.json({ items: item.media.map((disc) => discRepresentation(c, key, disc)) })
    } catch (error) {
      return musicProviderErrorResponse(c, error)
    }
  })

  routes.get('/album-editions/:mediaKey/discs/:discNumber', zValidator('param', discParams), async (c) => {
    try {
      const { mediaKey, discNumber } = c.req.valid('param')
      const item = await c.get('deps').musicProvider.details(await resolveMusicTargets(c.get('deps')), mediaKey)
      const disc = item.media.find((value) => value.position === discNumber)
      return disc ? c.json(discRepresentation(c, mediaKey, disc)) : problem(c, 404, 'not-found', 'Disc not found')
    } catch (error) {
      return musicProviderErrorResponse(c, error)
    }
  })

  routes.get('/album-editions/:mediaKey/discs/:discNumber/tracks', zValidator('param', discParams), async (c) => {
    try {
      const { mediaKey, discNumber } = c.req.valid('param')
      const item = await c.get('deps').musicProvider.details(await resolveMusicTargets(c.get('deps')), mediaKey)
      const disc = item.media.find((value) => value.position === discNumber)
      if (!disc) return problem(c, 404, 'not-found', 'Disc not found')
      return c.json({ items: disc.tracks.map((track) => trackRepresentation(c, mediaKey, discNumber, track)) })
    } catch (error) {
      return musicProviderErrorResponse(c, error)
    }
  })

  routes.get(
    '/album-editions/:mediaKey/discs/:discNumber/tracks/:trackNumber',
    zValidator('param', trackParams),
    async (c) => {
      try {
        const { mediaKey, discNumber, trackNumber } = c.req.valid('param')
        const item = await c.get('deps').musicProvider.details(await resolveMusicTargets(c.get('deps')), mediaKey)
        const track = item.media
          .find((value) => value.position === discNumber)
          ?.tracks.find((value) => value.position === trackNumber)
        return track
          ? c.json(trackRepresentation(c, mediaKey, discNumber, track))
          : problem(c, 404, 'not-found', 'Track not found')
      } catch (error) {
        return musicProviderErrorResponse(c, error)
      }
    },
  )

  routes.get(
    '/artists/:mediaKey',
    zValidator(
      'param',
      z.object({
        mediaKey: z
          .string()
          .trim()
          .refine((value) => parseMusicBrainzArtistKey(value) !== null, 'An artist identifier is required'),
      }),
    ),
    async (c) => {
      try {
        const mediaKey = c.req.valid('param').mediaKey
        const artist = await getMusicArtistPage(c.get('deps'), mediaKey, c.get('user')?.id)
        return c.json({
          ...artist,
          links: { self: catalogHref(c, `/artists/${encodeURIComponent(mediaKey)}`) },
          albums: artist.albums.map((album) => catalogItem(c, album)),
          essentialAlbums: artist.essentialAlbums?.map((album) => catalogItem(c, album)),
        })
      } catch (error) {
        return musicProviderErrorResponse(c, error)
      }
    },
  )

  routes.get('/music-source-items/:source/:type/:id', zValidator('param', sourceItemParams), async (c) => {
    try {
      const { source, type, id } = c.req.valid('param')
      const item = await getMusicSourceItem(c.get('deps'), source, type, id)
      return c.json({ ...item, links: { self: catalogHref(c, `/music-source-items/${source}/${type}/${id}`) } })
    } catch (error) {
      return musicProviderErrorResponse(c, error)
    }
  })

  routes.get(
    '/recordings/:mediaKey',
    zValidator('param', z.object({ mediaKey: keySchema('recording') })),
    async (c) => {
      try {
        const item = await readMusicRecording(c.get('deps'), c.req.valid('param').mediaKey)
        return c.json({
          ...item,
          links: { self: catalogHref(c, `/recordings/${encodeURIComponent(item.mediaKey)}`) },
          albumEditions: item.albumEditions.map((edition) => ({
            ...edition,
            links: { self: catalogHref(c, `/album-editions/${encodeURIComponent(edition.mediaKey)}`) },
          })),
          album: item.album && {
            ...item.album,
            links: { self: catalogHref(c, `/albums/${encodeURIComponent(item.album.mediaKey)}`) },
          },
        })
      } catch (error) {
        return musicProviderErrorResponse(c, error)
      }
    },
  )
}

async function albumWithRelated(
  c: Context<AppEnv>,
  item: MusicAlbumDetails,
  mediaKey: string,
  include?: 'artist-albums',
) {
  const album = albumRepresentation(c, item, mediaKey)
  if (!include) return album
  return { ...album, relatedAlbums: await readRelatedMusicAlbums(c.get('deps'), item) }
}

function albumRepresentation(
  c: Context<AppEnv>,
  item: MusicAlbumDetails,
  mediaKey: string,
): CatalogAlbum | CatalogAlbumEdition {
  const {
    detailMediaKey: _detailKey,
    releaseMbid: _releaseId,
    preferredRelease,
    releases: _releases,
    media,
    formats,
    aliases,
    barcode,
    ...summary
  } = item
  const albumKey = buildMusicBrainzMediaKey('release-group', item.releaseGroupMbid)
  const edition: CatalogAlbumEdition | null = preferredRelease
    ? {
        ...catalogItem(c, {
          ...summary,
          mediaKey: preferredRelease.mediaKey,
          resourceType: 'release' as const,
          mbid: preferredRelease.mbid,
        }),
        title: preferredRelease.title,
        albumMediaKey: albumKey,
        aliases,
        formats,
        barcode,
        status: preferredRelease.status,
        discs: media.map((disc) => discRepresentation(c, preferredRelease.mediaKey, disc)),
        links: {
          self: catalogHref(c, `/album-editions/${encodeURIComponent(preferredRelease.mediaKey)}`),
          album: catalogHref(c, `/albums/${encodeURIComponent(albumKey)}`),
          discs: catalogHref(c, `/album-editions/${encodeURIComponent(preferredRelease.mediaKey)}/discs`),
        },
      }
    : null
  if (parseMusicBrainzMediaKey(mediaKey)?.resourceType === 'release') {
    if (!edition) throw new MusicProviderError('Album edition metadata is missing.', 502, 'MUSICBRAINZ_REQUEST_FAILED')
    return edition
  }
  return {
    ...catalogItem(c, {
      ...summary,
      mediaKey: albumKey,
      resourceType: 'release-group' as const,
      mbid: item.releaseGroupMbid,
      releaseDate: item.firstReleaseDate,
      country: null,
    }),
    aliases,
    preferredEdition: edition,
  }
}

/** An album whose preferred edition is linked rather than embedded; its aliases are the edition's. */
function albumOverviewRepresentation(c: Context<AppEnv>, item: MusicAlbumOverview): CatalogAlbum {
  const { preferredEditionKey, ...summary } = item
  const album = catalogItem(c, { ...summary, releaseDate: item.firstReleaseDate, country: null })
  return {
    ...album,
    resourceType: 'release-group',
    aliases: [],
    preferredEdition: null,
    links: preferredEditionKey
      ? {
          ...album.links,
          preferredEdition: catalogHref(c, `/album-editions/${encodeURIComponent(preferredEditionKey)}`),
        }
      : album.links,
  }
}

function discRepresentation(c: Context<AppEnv>, key: string, disc: MusicAlbumDetails['media'][number]) {
  const self = catalogHref(c, `/album-editions/${encodeURIComponent(key)}/discs/${disc.position}`)
  return {
    ...disc,
    links: {
      self,
      tracks: `${self}/tracks`,
      albumEdition: catalogHref(c, `/album-editions/${encodeURIComponent(key)}`),
    },
  }
}

function trackRepresentation(
  c: Context<AppEnv>,
  key: string,
  discNumber: number,
  track: MusicAlbumDetails['media'][number]['tracks'][number],
) {
  const disc = catalogHref(c, `/album-editions/${encodeURIComponent(key)}/discs/${discNumber}`)
  return {
    ...track,
    links: {
      self: `${disc}/tracks/${track.position}`,
      disc,
      ...(track.recordingMediaKey
        ? { recording: catalogHref(c, `/recordings/${encodeURIComponent(track.recordingMediaKey)}`) }
        : {}),
    },
  }
}

function musicProviderErrorResponse(c: Context<AppEnv>, error: unknown) {
  if (!(error instanceof MusicProviderError)) throw error
  return problem(
    c,
    error.status as 400 | 404 | 429 | 502,
    error.status === 404 ? 'not-found' : error.status === 400 ? 'validation-error' : 'upstream-unavailable',
    error.status === 404
      ? 'Music resource not found'
      : error.status === 400
        ? error.message
        : 'The music provider is unavailable',
  )
}
