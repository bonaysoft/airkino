import { createJellyfinDeps } from '@server/composition'
import type { Env } from '@server/env'
import { createJellyfinApp } from '@tftt/airfin-core'
import { jellyfinWebNotice } from './jellyfin-web-notice'

export const JELLYFIN_BASE_PATH = '/jellyfin'

/** The built-in Jellyfin Server API that Jellyfin clients connect to at `<origin>/jellyfin`. */
export const jellyfinApp = createJellyfinApp({
  basePath: JELLYFIN_BASE_PATH,
  resolveDeps: (c) => createJellyfinDeps(c.env as Env),
})

export function isJellyfinPath(pathname: string): boolean {
  return pathname.toLowerCase() === JELLYFIN_BASE_PATH || pathname.toLowerCase().startsWith(`${JELLYFIN_BASE_PATH}/`)
}

const JELLYFIN_WEB_PATH = `${JELLYFIN_BASE_PATH}/web/`

/**
 * Jellyfin Desktop sends HEAD to the server address, follows its redirects and takes the path
 * before `/web` as the server, then opens what is there. The server address and `/jellyfin/web`
 * lead to `/jellyfin/web/`, where Airkino says it has no Jellyfin web app. Every other path under
 * `/jellyfin` returns null and stays with the Jellyfin server.
 */
export function jellyfinWebResponse(request: Request): Response | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const url = new URL(request.url)
  const pathname = url.pathname.toLowerCase()
  if (
    pathname === JELLYFIN_BASE_PATH ||
    pathname === `${JELLYFIN_BASE_PATH}/` ||
    pathname === `${JELLYFIN_BASE_PATH}/web`
  ) {
    return Response.redirect(new URL(JELLYFIN_WEB_PATH, url).toString(), 302)
  }
  if (pathname === JELLYFIN_WEB_PATH || pathname === `${JELLYFIN_WEB_PATH}index.html`) {
    return jellyfinWebNotice(request, `${url.origin}${JELLYFIN_BASE_PATH}`)
  }
  return null
}
