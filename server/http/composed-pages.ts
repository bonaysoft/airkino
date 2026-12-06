// The routes of the pages that merge the library with the requests and the subscriptions (see
// `usecases/composed-pages.ts`): each answers a page in one call.
import { zValidator } from '@hono/zod-validator'
import { calendarRangeDays } from '@server/domain/calendar'
import { idParamsSchema, problem } from '@server/kernel/http'
import { bookLibraryLinks, getLibraryBook, listLibraryBooks, musicLibraryLinks } from '@server/modules/library'
import { BookProviderError } from '@server/modules/metadata'
import { listCalendarEntries } from '@server/usecases/calendar'
import {
  getFavoriteSongs,
  getMusicCollection,
  heldBooksByAuthor,
  listMusicCollections,
  listOpenBookRequests,
  readMusicPageState,
  removeMusicCollection,
} from '@server/usecases/composed-pages'
import {
  disablePlaylistRequests,
  enablePlaylistRequests,
  PlaylistRequestsError,
} from '@server/usecases/playlist-requests'
import { getSubscription } from '@server/usecases/subscriptions'
import { bookAuthorKey, isBookMediaKey } from '@shared/book-address'
import { parseMusicBrainzArtistKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import { CALENDAR_MAX_RANGE_DAYS } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { requestRepresentation } from './requests'

const calendarDate = z.iso.date()
const calendarQuerySchema = z
  .object({
    from: calendarDate,
    to: calendarDate,
    language: z.string().trim().min(2).optional(),
  })
  .refine((value) => value.from <= value.to, { path: ['to'], message: 'to must not be before from' })
  .refine((value) => calendarRangeDays(value) <= CALENDAR_MAX_RANGE_DAYS, {
    path: ['to'],
    message: `The range may cover at most ${CALENDAR_MAX_RANGE_DAYS} days`,
  })

// Automatic requests take no settings: matched songs are requested as the member (ADR 0022).
const playlistRequestsSchema = z.object({}).strict()

const bookKeyParamsSchema = z.object({
  mediaKey: z.string().trim().refine(isBookMediaKey, 'A book identifier is required'),
})
/** `?author=<id>`: only the books by that author (`OL23919A` or `douban-<id>`), matched by id, never by name. */
const booksQuerySchema = z
  .object({
    author: z
      .string()
      .regex(/^(?:OL[0-9]+A|douban-[1-9][0-9]{0,15})$/)
      .optional(),
  })
  .strict()

/** The calendar of the works a member saved or follows. */
export function registerCalendarRoutes(routes: Hono<AppEnv>) {
  routes.get('/library/calendar-entries', zValidator('query', calendarQuerySchema), async (c) => {
    const items = await listCalendarEntries(c.get('deps'), c.get('user').id, c.req.valid('query'))
    return c.json({ items })
  })
}

/** A music page's state, and the member's lists of songs with their syncing and requests. */
export function registerMusicPageRoutes(routes: Hono<AppEnv>) {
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
        musicLibraryLinks(c),
      )
      return c.json({
        ...state,
        request: request ? requestRepresentation(c, request, true) : null,
        albumRequests: albumRequests.map((item) => requestRepresentation(c, item, true)),
      })
    },
  )
  // Saved albums are works the member marked, which `/library/items?kind=music` lists.
  routes.get('/library/music/collections', async (c) => {
    const items = await listMusicCollections(c.get('deps'), c.get('user').id)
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

  routes.get('/library/music/favorites', async (c) => {
    const item = await getFavoriteSongs(c.get('deps'), c.get('user').id)
    if (!item) return c.json({ error: 'Favorite music collection not found.' }, 404)
    return c.json(item)
  })
}

/** Books → Library: the held books, an author's with the follow and the open book requests. */
export function registerBookPageRoutes(routes: Hono<AppEnv>) {
  routes.get('/book-library/books', zValidator('query', booksQuerySchema), async (c) => {
    const { author } = c.req.valid('query')
    if (!author) return c.json({ items: await listLibraryBooks(c.get('deps'), c.get('user').id) })
    try {
      const deps = c.get('deps')
      const userId = c.get('user').id
      const key = bookAuthorKey(author)
      const [books, follow, requests] = await Promise.all([
        listLibraryBooks(deps, userId),
        key ? getSubscription(deps, userId, key) : null,
        listOpenBookRequests(deps),
      ])
      return c.json({
        items: heldBooksByAuthor(books, author),
        follow,
        // The library's open book requests, for the page to mark the author's works being got.
        requests: requests.map((request) => requestRepresentation(c, request, true)),
      })
    } catch (error) {
      if (!(error instanceof BookProviderError)) throw error
      if (error.status === 404) return problem(c, 404, 'not-found', 'Author not found')
      return problem(c, 502, 'upstream-unavailable', 'The book provider is unavailable')
    }
  })

  routes.get('/book-library/books/:mediaKey', zValidator('param', bookKeyParamsSchema), async (c) => {
    const deps = c.get('deps')
    const userId = c.get('user').id
    const { mediaKey } = c.req.valid('param')
    const details = getLibraryBook(deps, userId, mediaKey, bookLibraryLinks(c))
    if (c.req.query('include') === 'requests') {
      const [held, requests] = await Promise.all([details, deps.requestsRepo.listForItems(userId, [mediaKey])])
      return c.json({
        ...held,
        requests: requests
          .filter((item) => ['pending', 'approved'].includes(item.status))
          .map((item) => requestRepresentation(c, item, true)),
      })
    }
    const held = await details
    return held ? c.json(held) : problem(c, 404, 'not-found', 'The library holds none of this book')
  })
}
