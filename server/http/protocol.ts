import { readResourceConfig } from '@server/config'
import { startTrace } from '@server/observability/trace'
import type { Context, MiddlewareHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AppEnv } from './context'

export function pageRepresentation<T>(
  items: T[],
  page: number,
  pageSize: number,
  totalItems: number,
  totalPages = Math.ceil(totalItems / pageSize),
) {
  return { items, pagination: { page, pageSize, totalItems, totalPages } }
}

export const requestBoundaryMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const requestId = crypto.randomUUID()
  const trace = startTrace(c.req.raw.headers)
  c.set('requestId', requestId)
  c.set('trace', trace)
  const started = Date.now()
  try {
    await next()
  } finally {
    const principal = c.get('principal')
    const actorFingerprint =
      principal?.kind === 'agent' && principal.actor ? await claimFingerprint(principal.actor.sub) : undefined
    c.header('Request-Id', requestId)
    appendLink(
      c,
      `<${readResourceConfig(c.env).resourceUrl}/openapi.json>; rel="service-desc"; type="application/openapi+json"`,
    )
    console.info(
      JSON.stringify({
        event: 'http.request.completed',
        requestId,
        method: c.req.method,
        path: safeRequestPath(c.req.path),
        status: c.res.status,
        durationMs: Date.now() - started,
        traceId: trace.traceId,
        spanId: trace.spanId,
        principalKind: principal?.kind,
        principalUserId: principal?.userId,
        actorFingerprint,
      }),
    )
  }
}

export function logRequestFailure(error: unknown, c: Context<AppEnv>, status: number): void {
  const trace = c.get('trace')
  const cause = error instanceof Error ? error.cause : undefined
  console.error(
    JSON.stringify({
      event: 'http.request.failed',
      requestId: c.get('requestId'),
      method: c.req.method,
      path: safeRequestPath(c.req.path),
      status,
      traceId: trace?.traceId,
      spanId: trace?.spanId,
      errorClass: error instanceof Error ? error.name : 'UnknownError',
      errorMessage: safeErrorMessage(error instanceof Error ? error.message : String(error)),
      causeClass: cause instanceof Error ? cause.name : undefined,
      causeMessage: cause instanceof Error ? safeErrorMessage(cause.message) : undefined,
    }),
  )
}

function safeErrorMessage(message: string): string {
  if (message.startsWith('Failed query:')) return 'Database query failed.'
  const redacted = message.replace(/\b(https?:\/\/[^\s?]+)\?[^\s]*/gu, '$1?[redacted]')
  return redacted.length > 1_000 ? `${redacted.slice(0, 1_000)}…` : redacted
}

function safeRequestPath(path: string): string {
  return path.replace(/(\/downloads\/)(?:local:|local%3A)[^/]+/i, '$1[redacted]')
}

async function claimFingerprint(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  return btoa(String.fromCharCode(...digest))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

export const normalizeProblemMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next()
  if (c.res.status < 400 || c.res.headers.get('Content-Type')?.includes('application/problem+json')) return
  const contentType = c.res.headers.get('Content-Type') ?? ''
  if (!contentType.includes('application/json')) return

  let payload: Record<string, unknown>
  try {
    payload = (await c.res.clone().json()) as Record<string, unknown>
  } catch {
    return
  }
  const validationFailure = payload.success === false && 'error' in payload
  const validationIssues = extractValidationIssues(payload)
  const status = validationFailure ? 422 : c.res.status
  const title = problemTitle(status)
  const detail =
    typeof payload.error === 'string' ? payload.error : typeof payload.message === 'string' ? payload.message : title
  const requestId = c.get('requestId') ?? crypto.randomUUID()
  const headers = new Headers(c.res.headers)
  headers.set('Content-Type', 'application/problem+json')
  headers.set('Request-Id', requestId)
  c.res = new Response(
    JSON.stringify({
      type: `${readResourceConfig(c.env).appOrigin}/problems/${problemSlug(status)}`,
      title,
      status,
      detail,
      instance: `urn:request:${requestId}`,
      ...(typeof payload.code === 'string' ? { code: payload.code } : {}),
      ...(validationFailure
        ? {
            errors: validationIssues.length
              ? validationIssues
              : [{ pointer: '#', detail: 'Request validation failed' }],
          }
        : {}),
    }),
    { status, headers },
  )
}

export function problem(
  c: Context<AppEnv>,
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

export function requireMergePatch(c: Context<AppEnv>) {
  if (c.req.header('Content-Type')?.split(';', 1)[0].trim().toLowerCase() === 'application/merge-patch+json') {
    return null
  }
  return problem(c, 415, 'unsupported-media-type', 'PATCH requires application/merge-patch+json')
}

export function setPageLinks(
  c: Context<AppEnv>,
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

function appendLink(c: Context<AppEnv>, value: string): void {
  const existing = c.res.headers.get('Link')
  c.header('Link', existing ? `${existing}, ${value}` : value)
}

function extractValidationIssues(payload: Record<string, unknown>) {
  const error = payload.error
  if (!error || typeof error !== 'object') return []
  const record = error as { issues?: unknown; message?: unknown }
  let issues = record.issues
  if (!Array.isArray(issues) && typeof record.message === 'string') {
    try {
      issues = JSON.parse(record.message)
    } catch {
      return []
    }
  }
  if (!Array.isArray(issues)) return []
  return issues.flatMap((issue) => {
    if (!issue || typeof issue !== 'object') return []
    const record = issue as Record<string, unknown>
    return [
      {
        pointer: Array.isArray(record.path) ? requestPointer(record.path) : '#',
        detail: typeof record.message === 'string' ? record.message : 'Invalid value',
      },
    ]
  })
}

function requestPointer(path: unknown[]): string {
  if (path.length === 0) return '#'
  return `#/${path.map((segment) => String(segment).replaceAll('~', '~0').replaceAll('/', '~1')).join('/')}`
}

function problemTitle(status: number) {
  if (status === 401) return 'Authentication required'
  if (status === 403) return 'Authorization denied'
  if (status === 404) return 'Resource not found'
  if (status === 409) return 'Resource conflict'
  if (status === 412) return 'Precondition failed'
  if (status === 415) return 'Unsupported media type'
  if (status === 428) return 'Precondition required'
  if (status === 422) return 'Request validation failed'
  if (status >= 500) return 'The request could not be completed'
  return 'Invalid request'
}

function problemSlug(status: number) {
  return status === 422
    ? 'validation-error'
    : status === 412
      ? 'precondition-failed'
      : status === 428
        ? 'precondition-required'
        : `http-${status}`
}
