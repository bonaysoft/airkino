import { zValidator } from '@hono/zod-validator'
import { getNovel, getNovelChart, listNovelChapters, searchNovels } from '@server/usecases/novels'
import { NovelProviderError } from '@server/usecases/ports'
import { NOVEL_CHART_IDS } from '@shared/novels'
import type { NovelSearchItem } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { catalogHref } from './catalog-representations'
import type { AppEnv } from './context'
import { problem } from './protocol'

/** A novel's media key: `qidian:novel:<id>` or `jjwxc:novel:<id>`. */
export const NOVEL_MEDIA_KEY_PATTERN = '^(qidian|jjwxc):novel:[1-9][0-9]{0,15}$'

const novelQuery = z.object({ q: z.string().trim().min(1).max(200) }).strict()
const novelParams = z.object({ mediaKey: z.string().regex(new RegExp(NOVEL_MEDIA_KEY_PATTERN)) })

export function registerNovelRoutes(routes: Hono<AppEnv>) {
  routes.get(
    '/novel-charts/:novelChartId',
    zValidator('param', z.object({ novelChartId: z.enum(NOVEL_CHART_IDS) })),
    async (c) => {
      try {
        const items = await getNovelChart(c.get('deps'), c.req.valid('param').novelChartId)
        if (!items) return problem(c, 404, 'not-found', 'Novel chart not found')
        return c.json({ items: items.map((item) => novelRepresentation(c, item)) })
      } catch (error) {
        if (!(error instanceof NovelProviderError)) throw error
        return problem(c, 502, 'upstream-unavailable', 'The novel chart is unavailable')
      }
    },
  )

  routes.get('/novels', zValidator('query', novelQuery), async (c) => {
    try {
      const items = await searchNovels(c.get('deps'), c.req.valid('query').q)
      return c.json({ items: items.map((item) => novelRepresentation(c, item)) })
    } catch (error) {
      return novelProviderErrorResponse(c, error)
    }
  })

  routes.get('/novels/:mediaKey', zValidator('param', novelParams), async (c) => {
    try {
      return c.json(novelRepresentation(c, await getNovel(c.get('deps'), c.req.valid('param').mediaKey)))
    } catch (error) {
      return novelProviderErrorResponse(c, error)
    }
  })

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
  if (!(error instanceof NovelProviderError)) throw error
  if (error.status === 404) return problem(c, 404, 'not-found', 'Novel not found')
  return problem(c, 502, 'upstream-unavailable', 'The novel platform is unavailable')
}
