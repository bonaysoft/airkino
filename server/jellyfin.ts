import { createJellyfinApp } from '@tftt/airfin-core'
import { createJellyfinDeps } from './composition'
import type { Env } from './env'
import { jellyfinWebNotice } from './jellyfin-web-notice'

export const JELLYFIN_BASE_PATH = '/jellyfin'

export const jellyfinApp = createJellyfinApp({
  basePath: JELLYFIN_BASE_PATH,
  resolveDeps: (c) => createJellyfinDeps(c.env as Env),
})

export function isJellyfinPath(pathname: string): boolean {
  return pathname.toLowerCase() === JELLYFIN_BASE_PATH || pathname.toLowerCase().startsWith(`${JELLYFIN_BASE_PATH}/`)
}

const JELLYFIN_WEB_PATH = `${JELLYFIN_BASE_PATH}/web/`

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
