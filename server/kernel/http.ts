// What every route stands on, whichever module serves it: who the request acts for, and how a
// refusal is answered.
import { readResourceConfig } from '@server/config'
import type { Env } from '@server/env'
import type { TraceContext } from '@server/observability/trace'
import type { Context, MiddlewareHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { z } from 'zod'

/** The signed-in member a request acts for. */
export type Principal = {
  userId: string
  role: 'admin' | 'user'
}

/** What the request boundary and sign-in set on every request. */
export interface RequestVariables {
  principal: Principal
  requestId: string
  trace: TraceContext
}

/** The environment of a route that needs `Deps` of its module's use cases. */
export type RouteEnv<Deps, Variables extends object = object> = {
  Bindings: Env
  Variables: RequestVariables & Variables & { deps: Deps }
}

/** The environment every route has, whichever module serves it. */
export type RequestEnv = { Bindings: Env; Variables: RequestVariables }

export function problem<E extends RequestEnv>(
  c: Context<E>,
  status: ContentfulStatusCode,
  type: string,
  title: string,
  detail?: string,
  /** RFC 9457 extension members, such as the numbers a client words the problem with. */
  extensions?: object,
) {
  const requestId = c.get('requestId') ?? crypto.randomUUID()
  return c.json(
    {
      type: `${readResourceConfig(c.env).appOrigin}/problems/${type}`,
      title,
      status,
      detail: detail ?? title,
      instance: `urn:request:${requestId}`,
      ...extensions,
    },
    status,
    { 'Content-Type': 'application/problem+json', 'Request-Id': requestId },
  )
}

export function requireMergePatch<E extends RequestEnv>(c: Context<E>) {
  if (c.req.header('Content-Type')?.split(';', 1)[0].trim().toLowerCase() === 'application/merge-patch+json') {
    return null
  }
  return problem(c, 415, 'unsupported-media-type', 'PATCH requires application/merge-patch+json')
}

/** Administrators are signed-in members with the admin role. */
export function isAdministrator<E extends RequestEnv>(c: Context<E>): boolean {
  return c.get('principal').role === 'admin'
}

export const requireAdminMiddleware: MiddlewareHandler<RequestEnv> = async (c, next) => {
  if (!isAdministrator(c)) {
    return problem(c, 403, 'administrator-required', 'Administrator access required')
  }
  await next()
}

/** The path of a resource named by a non-empty id. */
export const idParamsSchema = z.object({
  id: z.string().trim().min(1),
})

export function pageRepresentation<T>(
  items: T[],
  page: number,
  pageSize: number,
  totalItems: number,
  totalPages = Math.ceil(totalItems / pageSize),
) {
  return { items, pagination: { page, pageSize, totalItems, totalPages } }
}

export function setPageLinks<E extends RequestEnv>(
  c: Context<E>,
  page: { page: number; pageSize: number },
  totalItems: number,
  query?: Record<string, string>,
): void {
  const totalPages = Math.ceil(totalItems / page.pageSize)
  const links: string[] = []
  const add = (targetPage: number, relation: string) => {
    const url = new URL(c.req.url)
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value)
    url.searchParams.set('page', String(targetPage))
    url.searchParams.set('pageSize', String(page.pageSize))
    links.push(`<${url.toString()}>; rel="${relation}"`)
  }
  add(1, 'first')
  if (page.page > 1) add(page.page - 1, 'prev')
  if (page.page < totalPages) add(page.page + 1, 'next')
  if (totalPages > 0) add(totalPages, 'last')
  for (const link of links) appendLink(c, link)
}

export function appendLink<E extends RequestEnv>(c: Context<E>, value: string): void {
  const existing = c.res.headers.get('Link')
  c.header('Link', existing ? `${existing}, ${value}` : value)
}

/** Who titles are read for: the signed-in member, and the interface language they asked in. */
export function readerOf(c: { get(key: 'principal'): { userId: string } }, language: string | undefined) {
  return { userId: c.get('principal').userId, language }
}
