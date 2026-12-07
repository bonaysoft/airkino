import { readResourceConfig } from '@server/config'
import { startTrace } from '@server/observability/trace'
import type { Context, MiddlewareHandler } from 'hono'
import type { RequestEnv } from './http'
import { appendLink, problem } from './http'

export const requestBoundaryMiddleware: MiddlewareHandler<RequestEnv> = async (c, next) => {
  const requestId = crypto.randomUUID()
  const trace = startTrace(c.req.raw.headers)
  c.set('requestId', requestId)
  c.set('trace', trace)
  const started = Date.now()
  try {
    await next()
  } finally {
    const principal = c.get('principal')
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
        principalUserId: principal?.userId,
      }),
    )
  }
}

export function logRequestFailure<E extends RequestEnv>(error: unknown, c: Context<E>, status: number): void {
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

const SESSION_CHALLENGE = 'Session realm="airkino"'

export const normalizeProblemMiddleware: MiddlewareHandler<RequestEnv> = async (c, next) => {
  await next()
  if (c.res.status === 401 && !c.res.headers.has('WWW-Authenticate')) {
    c.res = new Response(c.res.body, c.res)
    c.res.headers.set('WWW-Authenticate', SESSION_CHALLENGE)
  }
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
      ...(typeof payload.code === 'string' && isAccountsProtocol(c.req.path) ? { code: payload.code } : {}),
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

function isAccountsProtocol(path: string): boolean {
  return path.startsWith('/auth/')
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

export const collectionEnvelopeMiddleware: MiddlewareHandler<RequestEnv> = async (c, next) => {
  await next()
  if (c.res.status !== 200 || !c.res.headers.get('Content-Type')?.startsWith('application/json')) return
  const body: unknown = await c.res.clone().json()
  if (!isWholeCollection(body)) return
  const headers = new Headers(c.res.headers)
  headers.delete('Content-Length')
  const totalItems = body.items.length
  const pagination = { page: 1, pageSize: totalItems, totalItems, totalPages: 1 }
  c.res = new Response(JSON.stringify({ ...body, pagination }), { status: 200, headers })
}

function isWholeCollection(body: unknown): body is { items: unknown[] } {
  return (
    typeof body === 'object' &&
    body !== null &&
    Array.isArray((body as { items?: unknown }).items) &&
    !('pagination' in body)
  )
}

type CurrentRepresentation = (c: Context<RequestEnv>, request: Request) => Promise<Response>

export function conditionalRequestMiddleware(current: CurrentRepresentation): MiddlewareHandler<RequestEnv> {
  return async (c, next) => {
    const ifMatch = c.req.header('If-Match')
    if (ifMatch && ['PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
      const headers = new Headers(c.req.raw.headers)
      headers.delete('If-Match')
      headers.delete('Content-Type')
      const read = await current(c, new Request(c.req.url, { method: 'GET', headers }))
      const etag = read.headers.get('ETag')
      if (read.ok && etag && !matchesEtag(ifMatch, etag)) {
        return problem(
          c,
          412,
          'precondition-failed',
          'Precondition failed',
          'If-Match does not match the current ETag.',
        )
      }
    }
    await next()
    if (c.req.method !== 'GET' || c.res.status !== 200 || c.res.headers.has('ETag')) return
    if (!c.res.headers.get('Content-Type')?.startsWith('application/json')) return
    const digest = await crypto.subtle.digest('SHA-256', await c.res.clone().arrayBuffer())
    const etag = `"${[...new Uint8Array(digest).slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}"`
    c.res = new Response(c.res.body, c.res)
    c.res.headers.set('ETag', etag)
    const cacheControl = c.res.headers.get('Cache-Control')
    if (!cacheControl?.includes('no-transform')) {
      c.res.headers.set('Cache-Control', cacheControl ? `${cacheControl}, no-transform` : 'no-transform')
    }
  }
}

function matchesEtag(ifMatch: string, etag: string): boolean {
  const candidates = ifMatch.split(',').map((value) => value.trim())
  return candidates.includes('*') || (!etag.startsWith('W/') && candidates.includes(etag))
}
