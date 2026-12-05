import { zValidator } from '@hono/zod-validator'
import { startGlobalSearch } from '@server/usecases/global-search'
import { noteMetadataBusy } from '@server/usecases/metadata-cooldown'
import { MetadataBusyError } from '@server/usecases/resource-errors'
import { SEARCH_STREAM_TYPE, type SearchLine, searchQuerySchema } from '@shared/global-search'
import type { Hono } from 'hono'
import { stream } from 'hono/streaming'
import { availabilityLinks } from './availability'
import type { AppEnv } from './context'
import { viewer } from './download-streams'
import { logRequestFailure } from './protocol'

export function registerSearchRoutes(routes: Hono<AppEnv>) {
  routes.get('/search', zValidator('query', searchQuerySchema), (c) => {
    const deps = c.get('deps')
    c.header('Content-Type', SEARCH_STREAM_TYPE)
    c.header('Cache-Control', 'private, no-store')
    c.header('Content-Encoding', 'identity')
    return stream(c, async (output) => {
      const searches = startGlobalSearch(deps, c.req.valid('query'), viewer(c), availabilityLinks(c))
      await Promise.all(
        searches.map(async ({ group, answer }) => {
          const line: SearchLine = await answer.catch(async (error: unknown) => {
            if (error instanceof MetadataBusyError) {
              await noteMetadataBusy(deps, error, Date.now()).catch((cause: unknown) =>
                logRequestFailure(cause, c, 500),
              )
            }
            logRequestFailure(error, c, error instanceof MetadataBusyError ? 503 : 502)
            return { group, failed: true } as const
          })
          if (!output.aborted) await output.writeln(JSON.stringify(line))
        }),
      )
    })
  })
}
