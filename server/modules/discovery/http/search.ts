import { zValidator } from '@hono/zod-validator'
import { MetadataBusyError } from '@server/kernel/errors'
import { logRequestFailure } from '@server/kernel/protocol'
import { viewer } from '@server/modules/acquisition'
import { holdMetadataCooldown } from '@server/modules/metadata'
import { SEARCH_STREAM_TYPE, type SearchLine, searchQuerySchema } from '@shared/global-search'
import type { Hono } from 'hono'
import { stream } from 'hono/streaming'
import { startGlobalSearch } from '../usecases/global-search'
import { availabilityLinks } from './availability'
import type { DiscoveryEnv } from './env'

export function registerSearchRoutes(routes: Hono<DiscoveryEnv>) {
  routes.get('/search', zValidator('query', searchQuerySchema), (c) => {
    const deps = c.get('deps')
    c.header('Content-Type', SEARCH_STREAM_TYPE)
    c.header('Cache-Control', 'private, no-store')
    c.header('Content-Encoding', 'identity')
    return stream(c, async (output) => {
      const requestSignal = c.req.raw.signal
      const disconnected = new AbortController()
      const abortStream = () => output.abort()
      output.onAbort(() => disconnected.abort())
      requestSignal.addEventListener('abort', abortStream, { once: true })
      if (requestSignal.aborted) abortStream()

      let retryAfterSeconds = 0
      const onBusy = (seconds: number) => {
        retryAfterSeconds = Math.max(retryAfterSeconds, seconds)
      }
      try {
        const signal = disconnected.signal
        if (signal.aborted) return
        const searches = startGlobalSearch(deps, c.req.valid('query'), viewer(c), availabilityLinks(c), {
          signal,
          onBusy,
        })
        await Promise.all(
          searches.map(async ({ group, answer }) => {
            const line: SearchLine = await answer.catch((error: unknown) => {
              const busy = error instanceof MetadataBusyError
              if (!signal.aborted) {
                if (busy) onBusy(error.retryAfterSeconds)
                logRequestFailure(error, c, busy ? 503 : 502)
              }
              return { group, failed: true } as const
            })
            if (!signal.aborted) await output.writeln(JSON.stringify(line))
          }),
        )
      } finally {
        if (retryAfterSeconds > 0) {
          const saveCooldown = () =>
            holdMetadataCooldown(deps, retryAfterSeconds, Date.now()).catch((error: unknown) =>
              logRequestFailure(error, c, 500),
            )
          if (deps.defer) deps.defer(saveCooldown)
          else await saveCooldown()
        }
        requestSignal.removeEventListener('abort', abortStream)
      }
    })
  })
}
