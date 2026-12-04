import { zValidator } from '@hono/zod-validator'
import { followNovel, listNovelFollows, markNovelSeen, unfollowNovel } from '@server/usecases/novel-follows'
import { NovelProviderError } from '@server/usecases/ports'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { NOVEL_MEDIA_KEY_PATTERN } from './novels'
import { problem } from './protocol'

const params = z.object({ mediaKey: z.string().regex(new RegExp(NOVEL_MEDIA_KEY_PATTERN)) })

/** The caller's follows of web novels: told of new chapters, never got (ADR 0018). */
export function registerNovelFollowRoutes(routes: Hono<AppEnv>) {
  routes.get('/novel-follows', async (c) => {
    return c.json({ items: await listNovelFollows(c.get('deps'), c.get('user').id) })
  })

  routes.put('/novel-follows/:mediaKey', zValidator('param', params), async (c) => {
    try {
      return c.json(await followNovel(c.get('deps'), c.get('user').id, c.req.valid('param').mediaKey))
    } catch (error) {
      if (!(error instanceof NovelProviderError)) throw error
      if (error.status === 404) return problem(c, 404, 'not-found', 'Novel not found')
      return problem(c, 502, 'upstream-unavailable', 'The novel platform is unavailable')
    }
  })

  routes.delete('/novel-follows/:mediaKey', zValidator('param', params), async (c) => {
    await unfollowNovel(c.get('deps'), c.get('user').id, c.req.valid('param').mediaKey)
    return c.body(null, 204)
  })

  routes.post('/novel-follows/:mediaKey/seen', zValidator('param', params), async (c) => {
    await markNovelSeen(c.get('deps'), c.get('user').id, c.req.valid('param').mediaKey)
    return c.body(null, 204)
  })
}
