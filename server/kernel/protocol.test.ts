import type { Env } from '@server/env'
import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { describe, expect, it, vi } from 'vitest'
import type { RequestEnv } from './http'
import { boundedCollection, pageQuery, pageResponse, pageSlice, problem, setPageLinks } from './http'
import {
  conditionalRequestMiddleware,
  logRequestFailure,
  normalizeProblemMiddleware,
  requestBoundaryMiddleware,
} from './protocol'

const env = {
  PUBLIC_APP_ORIGIN: 'https://airkino.test',
} as unknown as Env

function protocolApp() {
  const app = new Hono<RequestEnv>()
  app.use('*', normalizeProblemMiddleware)
  app.get('/error/:status', (c) =>
    c.json({ error: 'safe detail' }, Number(c.req.param('status')) as ContentfulStatusCode),
  )
  app.get('/problem', (c) => problem(c, 409, 'conflict', 'Conflict title'))
  app.get('/validation/issues', (c) =>
    c.json(
      {
        success: false,
        error: { issues: [{ path: ['body', 'name'], message: 'Name is required' }, null] },
      },
      400,
    ),
  )
  app.get('/validation/message', (c) =>
    c.json({ success: false, error: { message: JSON.stringify([{ message: 'Invalid value' }]) } }, 400),
  )
  app.get('/validation/unparseable', (c) => c.json({ success: false, error: { message: 'not-json' } }, 400))
  app.get('/plain', (c) => c.text('plain failure', 502))
  app.get('/invalid-json', (_c) => new Response('{', { status: 502, headers: { 'Content-Type': 'application/json' } }))
  return app
}

describe('HTTP protocol helpers', () => {
  it('redacts temporary local download capabilities from success and failure logs', async () => {
    const app = new Hono<RequestEnv>()
    app.use('*', requestBoundaryMiddleware)
    app.get('/api/downloads/:id/content', (c) => {
      logRequestFailure(new Error('File source unavailable'), c, 502)
      return problem(c, 502, 'source-unavailable', 'Source unavailable')
    })
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await app.request('/api/downloads/local:private-capability/content', undefined, env)
      for (const log of [info, error]) {
        expect(JSON.parse(String(log.mock.calls.at(-1)?.[0])).path).toBe('/api/downloads/[redacted]/content')
        expect(JSON.stringify(log.mock.calls)).not.toContain('private-capability')
      }
    } finally {
      info.mockRestore()
      error.mockRestore()
    }
  })

  it('normalizes JSON errors to stable Problem Details titles', async () => {
    const app = protocolApp()
    const expected = new Map([
      [401, 'Authentication required'],
      [403, 'Authorization denied'],
      [404, 'Resource not found'],
      [409, 'Resource conflict'],
      [412, 'Precondition failed'],
      [428, 'Precondition required'],
      [500, 'The request could not be completed'],
      [400, 'Invalid request'],
    ])
    for (const [status, title] of expected) {
      const response = await app.request(`/error/${status}`, undefined, env)
      expect(response.status).toBe(status)
      expect(await response.json()).toMatchObject({ title, detail: 'safe detail', status })
    }
  })

  it('preserves existing Problem Details and uses the title as default detail', async () => {
    const response = await protocolApp().request('/problem', undefined, env)
    expect(await response.json()).toMatchObject({ title: 'Conflict title', detail: 'Conflict title' })
  })

  it('extracts structured and serialized validation issues', async () => {
    const app = protocolApp()
    const structured = await app.request('/validation/issues', undefined, env)
    expect(await structured.json()).toMatchObject({
      status: 422,
      errors: [{ pointer: '#/body/name', detail: 'Name is required' }],
    })
    const serialized = await app.request('/validation/message', undefined, env)
    expect(await serialized.json()).toMatchObject({ errors: [{ pointer: '#', detail: 'Invalid value' }] })
    const unparseable = await app.request('/validation/unparseable', undefined, env)
    expect(await unparseable.json()).toMatchObject({
      errors: [{ pointer: '#', detail: 'Request validation failed' }],
    })
  })

  it('does not relabel non-JSON or malformed JSON responses', async () => {
    const app = protocolApp()
    expect((await app.request('/plain', undefined, env)).headers.get('content-type')).toContain('text/plain')
    expect(await (await app.request('/invalid-json', undefined, env)).text()).toBe('{')
  })

  it('correlates request logs with W3C trace and span identifiers', async () => {
    const app = new Hono<RequestEnv>()
    app.use('*', requestBoundaryMiddleware)
    app.get('/trace', (c) => c.json({ ok: true }))
    app.get('/page', (c) => {
      setPageLinks(c, { page: 2, pageSize: 20 }, 61)
      return c.json({ items: [], pagination: { page: 2, pageSize: 20, totalItems: 61, totalPages: 4 } })
    })
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})

    const response = await app.request(
      '/trace',
      {
        headers: {
          traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
          tracestate: 'vendor=value',
        },
      },
      env,
    )

    expect(response.status).toBe(200)
    const entry = JSON.parse(String(log.mock.calls.at(-1)?.[0]))
    expect(entry).toMatchObject({
      requestId: expect.any(String),
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: expect.stringMatching(/^[0-9a-f]{16}$/),
    })
    expect(entry.spanId).not.toBe('00f067aa0ba902b7')
    expect(JSON.stringify(entry)).not.toContain('vendor=value')
    const page = await app.request('/page?status=running', undefined, env)
    expect(page.headers.get('link')).toContain('rel="service-desc"')
    expect(page.headers.get('link')).toContain('status=running&page=3&pageSize=20>; rel="next"')
    expect(page.headers.get('link')).toContain('status=running&page=1&pageSize=20>; rel="first"')
    log.mockRestore()
  })

  it('logs unexpected request errors with operation, trace, and cause context', async () => {
    const app = new Hono<RequestEnv>()
    app.use('*', requestBoundaryMiddleware)
    app.get('/failure', () => {
      throw new Error('Failed query: INSERT INTO snapshots\nparams: private-release-title', {
        cause: new Error('D1_ERROR: too many SQL variables'),
      })
    })
    app.onError((error, c) => {
      logRequestFailure(error, c, 500)
      return problem(c, 500, 'internal-error', 'The request could not be completed')
    })
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await app.request('/failure', undefined, env)

    expect(response.status).toBe(500)
    expect(await response.json()).not.toHaveProperty('errorMessage')
    const entry = JSON.parse(String(error.mock.calls.at(-1)?.[0]))
    expect(entry).toMatchObject({
      event: 'http.request.failed',
      requestId: expect.any(String),
      method: 'GET',
      path: '/failure',
      status: 500,
      traceId: expect.stringMatching(/^[0-9a-f]{32}$/),
      spanId: expect.stringMatching(/^[0-9a-f]{16}$/),
      errorClass: 'Error',
      errorMessage: 'Database query failed.',
      causeClass: 'Error',
      causeMessage: 'D1_ERROR: too many SQL variables',
    })
    expect(JSON.stringify(entry)).not.toContain('private-release-title')
    info.mockRestore()
    error.mockRestore()
  })

  it('challenges a request without credentials and drops a code from API problems', async () => {
    const app = new Hono<RequestEnv>()
    app.use('*', normalizeProblemMiddleware)
    app.get('/api/locked', (c) => problem(c, 401, 'authentication-required', 'Authentication required'))
    app.get('/api/node', (c) => {
      c.header('WWW-Authenticate', 'DPoP algs="EdDSA"')
      return problem(c, 401, 'invalid-node-proof', 'The node proof is invalid')
    })
    app.get('/api/coded', (c) => c.json({ code: 'SOMETHING', error: 'Refused' }, 409))
    app.get('/auth/coded', (c) => c.json({ code: 'BANNED_USER', message: 'Banned' }, 403))

    expect((await app.request('/api/locked', {}, env)).headers.get('WWW-Authenticate')).toBe('Session realm="airkino"')
    expect((await app.request('/api/node', {}, env)).headers.get('WWW-Authenticate')).toBe('DPoP algs="EdDSA"')
    expect(await (await app.request('/api/coded', {}, env)).json()).not.toHaveProperty('code')
    expect(await (await app.request('/auth/coded', {}, env)).json()).toMatchObject({ code: 'BANNED_USER' })
  })

  it('pages a collection with one profile, built once, and answers a bounded one whole', async () => {
    const app = new Hono<RequestEnv>()
    const all = ['a', 'b', 'c', 'd', 'e']
    app.get('/letters', (c) => {
      const query = pageQuery({ pageSize: 2, maxPageSize: 3 }).parse(c.req.query())
      return pageResponse(c, query, pageSlice(all, query), all.length)
    })
    app.get('/channels', (c) => c.json(boundedCollection(['x'])))
    app.get('/none', (c) => c.json(boundedCollection([])))

    const first = await app.request('/letters', undefined, env)
    expect(await first.json()).toEqual({
      items: ['a', 'b'],
      pagination: { page: 1, pageSize: 2, totalItems: 5, totalPages: 3 },
    })
    expect(first.headers.get('link')).toContain('page=2&pageSize=2>; rel="next"')
    expect(first.headers.get('link')).toContain('page=3&pageSize=2>; rel="last"')
    expect(first.headers.get('link')).not.toContain('rel="prev"')
    const last = await app.request('/letters?page=3', undefined, env)
    expect(await last.json()).toMatchObject({ items: ['e'], pagination: { page: 3 } })
    expect(last.headers.get('link')).not.toContain('rel="next"')
    expect(() => pageQuery({ maxPageSize: 3 }).parse({ pageSize: '4' })).toThrow()
    expect(await (await app.request('/channels', undefined, env)).json()).toEqual({
      items: ['x'],
      pagination: { page: 1, pageSize: 1, totalItems: 1, totalPages: 1 },
    })
    expect(await (await app.request('/none', undefined, env)).json()).toEqual({
      items: [],
      pagination: { page: 1, pageSize: 0, totalItems: 0, totalPages: 0 },
    })
  })

  it('tags a JSON representation with an ETag and refuses a change made from a stale one', async () => {
    let name = 'first'
    const writes: string[] = []
    const app = new Hono<RequestEnv>()
    app.use(
      '*',
      conditionalRequestMiddleware((_c, request) => Promise.resolve(app.fetch(request, env))),
    )
    app.get('/things/:id', (c) => {
      c.header('Cache-Control', 'private, no-store')
      return c.json({ id: c.req.param('id'), name })
    })
    app.get('/hidden/:id', (c) => c.json({ error: 'Forbidden' }, 403))
    app.patch('/things/:id', async (c) => {
      name = ((await c.req.json()) as { name: string }).name
      writes.push(name)
      return c.json({ id: c.req.param('id'), name })
    })
    app.put('/hidden/:id', (c) => c.json({ error: 'Forbidden' }, 403))
    app.get('/file', (c) => c.body('bytes', 200, { 'Content-Type': 'application/octet-stream' }))

    const read = await app.request('/things/1', {}, env)
    const etag = read.headers.get('ETag')
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/)
    expect(read.headers.get('Cache-Control')).toBe('private, no-store, no-transform')
    expect((await app.request('/file', {}, env)).headers.has('ETag')).toBe(false)

    const patch = (ifMatch?: string) =>
      app.request(
        '/things/1',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...(ifMatch ? { 'If-Match': ifMatch } : {}) },
          body: JSON.stringify({ name: `after ${ifMatch ?? 'none'}` }),
        },
        env,
      )
    expect((await patch(etag ?? '')).status).toBe(200)
    const stale = await patch(etag ?? '')
    expect(stale.status).toBe(412)
    expect(await stale.json()).toMatchObject({ type: 'https://airkino.test/problems/precondition-failed' })
    expect((await patch('*')).status).toBe(200)
    expect((await patch()).status).toBe(200)
    expect(writes).toEqual([`after ${etag}`, 'after *', 'after none'])
    expect((await app.request('/hidden/1', { method: 'PUT', headers: { 'If-Match': '"old"' } }, env)).status).toBe(412)
    expect((await app.request('/hidden/1', { method: 'PUT', headers: { 'If-Match': '*' } }, env)).status).toBe(412)
    expect((await app.request('/hidden/1', { method: 'PUT' }, env)).status).toBe(403)
    const absent = await app.request('/things', { method: 'DELETE', headers: { 'If-Match': '*' } }, env)
    expect(absent.status).toBe(412)
    expect(writes).toHaveLength(3)
  })
})
