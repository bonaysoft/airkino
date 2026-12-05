import { zValidator } from '@hono/zod-validator'
import {
  browseNovels,
  getNovel,
  getNovelChart,
  listNovelChapters,
  listNovelGenres,
  searchNovels,
} from '@server/usecases/novels'
import { NovelProviderError } from '@server/usecases/ports'
import { MetadataBusyError } from '@server/usecases/resource-errors'
import { NOVEL_CHART_IDS } from '@shared/novels'
import { NOVEL_PLATFORMS, type NovelSearchItem } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { catalogHref } from './catalog-representations'
import type { AppEnv } from './context'
import { problem } from './protocol'

/** A novel's media key: `qidian:novel:<id>` or `jjwxc:novel:<id>`. */
export const NOVEL_MEDIA_KEY_PATTERN = '^(qidian|jjwxc):novel:[1-9][0-9]{0,15}$'

const displayLanguage = z.string().min(2).max(35).optional()
const novelQuery = z.object({ q: z.string().trim().min(1).max(200), language: displayLanguage }).strict()
const novelParams = z.object({ mediaKey: z.string().regex(new RegExp(NOVEL_MEDIA_KEY_PATTERN)) })
const novelPlatform = z.object({ platform: z.enum(NOVEL_PLATFORMS) })
const catalogueQuery = novelPlatform
  .extend({
    genre: z.string().trim().min(1).max(100).optional(),
    status: z.enum(['serializing', 'finished']).optional(),
    page: z.coerce.number().int().min(1).optional(),
    language: displayLanguage,
  })
  .strict()

export function registerNovelRoutes(routes: Hono<AppEnv>) {
  routes.get('/novel-genres', zValidator('query', novelPlatform.strict()), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    try {
      const items = await listNovelGenres(c.get('deps'), c.req.valid('query').platform)
      return c.json({ available: items !== null, items: items ?? [] })
    } catch (error) {
      return novelProviderErrorResponse(c, error)
    }
  })

  routes.get('/novel-catalogue', zValidator('query', catalogueQuery), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    try {
      const { language, ...input } = c.req.valid('query')
      const result = await browseNovels(c.get('deps'), input, language)
      if (!result) return problem(c, 503, 'upstream-unavailable', 'The novel catalogue is unavailable')
      c.header('Cache-Control', 'private, max-age=300')
      return c.json({ ...result, items: result.items.map((item) => novelRepresentation(c, item)) })
    } catch (error) {
      return novelProviderErrorResponse(c, error)
    }
  })

  routes.get(
    '/novel-charts/:novelChartId',
    zValidator('param', z.object({ novelChartId: z.enum(NOVEL_CHART_IDS) })),
    zValidator('query', z.object({ language: displayLanguage })),
    async (c) => {
      try {
        const items = await getNovelChart(
          c.get('deps'),
          c.req.valid('param').novelChartId,
          c.req.valid('query').language,
        )
        c.header('Cache-Control', 'private, max-age=300')
        return c.json({ items: items.map((item) => novelRepresentation(c, item)) })
      } catch (error) {
        return novelProviderErrorResponse(c, error)
      }
    },
  )

  routes.get('/novels', zValidator('query', novelQuery), async (c) => {
    try {
      const { q, language } = c.req.valid('query')
      const items = await searchNovels(c.get('deps'), q, language)
      c.header('Cache-Control', 'private, max-age=300')
      return c.json({ items: items.map((item) => novelRepresentation(c, item)) })
    } catch (error) {
      return novelProviderErrorResponse(c, error)
    }
  })

  routes.get(
    '/novels/:mediaKey',
    zValidator('param', novelParams),
    zValidator('query', z.object({ language: displayLanguage })),
    async (c) => {
      try {
        const novel = await getNovel(c.get('deps'), c.req.valid('param').mediaKey, c.req.valid('query').language)
        if (novel.attributionUrl) c.header('Cache-Control', 'private, max-age=300')
        return c.json(novelRepresentation(c, novel))
      } catch (error) {
        return novelProviderErrorResponse(c, error)
      }
    },
  )

  routes.get('/novels/:mediaKey/chapters', zValidator('param', novelParams), async (c) => {
    try {
      return c.json({ items: await listNovelChapters(c.get('deps'), c.req.valid('param').mediaKey) })
    } catch (error) {
      return novelProviderErrorResponse(c, error)
    }
  })
}

function novelRepresentation<T extends NovelSearchItem>(c: Context<AppEnv>, item: T) {
  const self = catalogHref(c, `/novels/${encodeURIComponent(item.mediaKey)}`)
  return { ...item, links: { self, chapters: `${self}/chapters` } }
}

function novelProviderErrorResponse(c: Context<AppEnv>, error: unknown) {
  if (error instanceof MetadataBusyError) {
    c.header('Retry-After', String(error.retryAfterSeconds))
    return problem(c, 429, 'rate-limited', error.message)
  }
  if (!(error instanceof NovelProviderError)) throw error
  if (error.status === 404) return problem(c, 404, 'not-found', 'Novel not found')
  if (error.status === 429) {
    if (error.retryAfterSeconds !== undefined) c.header('Retry-After', String(error.retryAfterSeconds))
    return problem(c, 429, 'rate-limited', 'The novel catalogue rate limit has been reached')
  }
  if (error.status === 400) return problem(c, 422, 'validation', 'Invalid novel catalogue criteria')
  if (error.status === 503) return problem(c, 503, 'upstream-unavailable', 'The novel source is unavailable')
  return problem(c, 502, 'upstream-unavailable', 'The novel platform is unavailable')
}
