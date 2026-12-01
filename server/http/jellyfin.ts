import { createJellyfinApp } from '@bonaysoft/airfin-core'
import { createJellyfinDeps } from '@server/composition'
import type { Env } from '@server/env'

export const JELLYFIN_BASE_PATH = '/jellyfin'

/** The built-in Jellyfin Server API that Jellyfin clients connect to at `<origin>/jellyfin`. */
export const jellyfinApp = createJellyfinApp({
  basePath: JELLYFIN_BASE_PATH,
  resolveDeps: (c) => createJellyfinDeps(c.env as Env),
})

export function isJellyfinPath(pathname: string): boolean {
  return pathname.toLowerCase() === JELLYFIN_BASE_PATH || pathname.toLowerCase().startsWith(`${JELLYFIN_BASE_PATH}/`)
}
