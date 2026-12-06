import { env } from 'cloudflare:test'
import type { RawEnv } from '@server/env'
import worker from '@server/worker'
import { describe, expect, it } from 'vitest'
import { sessionCookie, sessionInsert, TEST_AUTH_SECRET } from './sessions'

const executionContext = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext

/** The environment Cloudflare would pass: no resolved secrets or settings, and no PUBLIC_APP_ORIGIN. */
function rawEnv(overrides: Partial<RawEnv>): RawEnv {
  const {
    PUBLIC_APP_ORIGIN: _origin,
    authSecret: _auth,
    connectorCredentialsSecret: _connector,
    downloadResourceRefSecret: _ref,
    settings: _settings,
    ...bindings
  } = env
  return { ...bindings, ...overrides } as RawEnv
}

async function adminCookie(authSecret: string): Promise<string> {
  const userId = crypto.randomUUID()
  const token = crypto.randomUUID()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, created_at, updated_at)
       VALUES (?, 'Admin', ?, 'admin', 0, ?, ?)`,
    ).bind(userId, `${userId}@airkino.test`, Date.now(), Date.now()),
    sessionInsert(env.DB, userId, token),
  ])
  return sessionCookie(token, authSecret)
}

function call(testEnv: RawEnv, origin: string, path: string, cookie: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('cookie', cookie)
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/merge-patch+json')
  return worker.fetch(new Request(`${origin}${path}`, { ...init, headers }), testEnv, executionContext)
}

async function derivedAuthSecret(testEnv: RawEnv, origin: string): Promise<string> {
  // Any request resolves the instance secret; the derived session secret is what Better Auth signs with.
  await worker.fetch(new Request(`${origin}/api/health`), testEnv, executionContext)
  const { resolveRuntimeEnv } = await import('@server/composition')
  return (await resolveRuntimeEnv(testEnv)).authSecret
}

describe('Admin › Instance', () => {
  it('takes the first administrator’s origin until an administrator changes it [spec: admin/site-origin-api]', async () => {
    const testEnv = rawEnv({})
    // The anonymous request in derivedAuthSecret comes from a stray host and saves nothing.
    const cookie = await adminCookie(await derivedAuthSecret(testEnv, 'https://stray.airkino.test'))
    const background = await import('@server/composition').then((m) => m.resolveRuntimeEnv(testEnv))
    expect(background.PUBLIC_APP_ORIGIN).toBeUndefined()

    const first = await call(testEnv, 'https://first.airkino.test', '/api/instance-settings', cookie)
    expect(await first.json()).toMatchObject({ site: { origin: 'https://first.airkino.test', source: 'setting' } })
    const read = await call(testEnv, 'https://other.airkino.test', '/api/instance-settings', cookie)
    expect(read.status).toBe(200)
    expect(await read.json()).toMatchObject({ site: { origin: 'https://first.airkino.test', source: 'setting' } })

    const invalid = await call(testEnv, 'https://first.airkino.test', '/api/instance-settings', cookie, {
      method: 'PATCH',
      body: JSON.stringify({ siteOrigin: 'http://media.airkino.test/app' }),
    })
    expect(invalid.status).toBe(422)

    const saved = await call(testEnv, 'https://first.airkino.test', '/api/instance-settings', cookie, {
      method: 'PATCH',
      body: JSON.stringify({ siteOrigin: 'https://media.airkino.test/' }),
    })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ site: { origin: 'https://media.airkino.test', source: 'setting' } })

    const contract = await worker.fetch(
      new Request('https://first.airkino.test/api/openapi.json'),
      testEnv,
      executionContext,
    )
    expect(await contract.json()).toMatchObject({ servers: [{ url: 'https://media.airkino.test/api' }] })
  })

  it('shows PUBLIC_APP_ORIGIN and refuses to change it [spec: admin/site-origin-from-environment]', async () => {
    const testEnv = rawEnv({ PUBLIC_APP_ORIGIN: 'https://airkino.test' })
    const cookie = await adminCookie(await derivedAuthSecret(testEnv, 'https://airkino.test'))

    const read = await call(testEnv, 'https://airkino.test', '/api/instance-settings', cookie)
    expect(await read.json()).toMatchObject({ site: { origin: 'https://airkino.test', source: 'environment' } })

    const change = await call(testEnv, 'https://airkino.test', '/api/instance-settings', cookie, {
      method: 'PATCH',
      body: JSON.stringify({ siteOrigin: 'https://media.airkino.test' }),
    })
    expect(change.status).toBe(409)
  })

  it('applies the mail sender, Trakt app, music tagging and Stremio limit to the next request [spec: admin/instance-settings-api]', async () => {
    const testEnv = rawEnv({ PUBLIC_APP_ORIGIN: 'https://airkino.test' })
    const cookie = await adminCookie(await derivedAuthSecret(testEnv, 'https://airkino.test'))

    const saved = await call(testEnv, 'https://airkino.test', '/api/instance-settings', cookie, {
      method: 'PATCH',
      body: JSON.stringify({
        mailFrom: 'no-reply@airkino.test',
        trakt: { clientId: 'trakt-client', clientSecret: 'trakt-secret' },
        musicAutoTagging: true,
        stremioLiveStreamLimit: 3,
      }),
    })
    expect(saved.status).toBe(200)
    const body = await saved.json()
    expect(body).toMatchObject({
      mail: { available: true, from: 'no-reply@airkino.test' },
      trakt: { clientId: 'trakt-client', configured: true },
      musicAutoTagging: true,
      stremioLiveStreamLimit: 3,
    })
    expect(JSON.stringify(body)).not.toContain('trakt-secret')
    const stored = await env.DB.prepare(
      `SELECT value, value_encrypted FROM site_settings WHERE key = 'trakt_app'`,
    ).first<{ value: string | null; value_encrypted: string | null }>()
    expect(stored?.value).toBeNull()
    expect(stored?.value_encrypted).toMatch(/^v1\./u)
    expect(stored?.value_encrypted).not.toContain('trakt-secret')

    const plain = await call(testEnv, 'https://airkino.test', '/api/instance-settings', cookie, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ musicAutoTagging: false }),
    })
    expect(plain.status).toBe(415)
  })

  it('lets an administrator order the downloaders and set the pause limit [spec: downloads/routing-order, downloads/pause-limit]', async () => {
    const testEnv = rawEnv({ PUBLIC_APP_ORIGIN: 'https://airkino.test' })
    const cookie = await adminCookie(await derivedAuthSecret(testEnv, 'https://airkino.test'))
    const api = (path: string, init: RequestInit = {}) => call(testEnv, 'https://airkino.test', path, cookie, init)
    const create = async (description: string) => {
      const response = await api('/api/downloaders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ description, kind: 'airkino_agent', credentials: {}, options: {}, enabled: true }),
      })
      expect(response.status).toBe(201)
      return ((await response.json()) as { id: string }).id
    }
    const read = async () => (await (await api('/api/instance-settings')).json()) as { pauseLimitMinutes: number }
    const order = async () =>
      ((await (await api('/api/downloader-order')).json()) as { items: { id: string }[] }).items.map(({ id }) => id)
    const setOrder = (ids: string[]) =>
      api('/api/downloader-order', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ order: ids }),
      })
    // Community allows one node of its own; the order lists it, and saving it keeps it first.
    const own = await create('Own node')
    expect((await read()).pauseLimitMinutes).toBe(30)
    expect(await order()).toContain(own)

    const savedOrder = await setOrder([own])
    expect(savedOrder.status).toBe(200)
    expect((await order())[0]).toBe(own)
    const saved = await api('/api/instance-settings', {
      method: 'PATCH',
      body: JSON.stringify({ pauseLimitMinutes: 60 }),
    })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ pauseLimitMinutes: 60 })
    expect((await read()).pauseLimitMinutes).toBe(60)

    // A downloader listed twice, or a limit out of range, is refused.
    expect((await setOrder([own, own])).status).toBe(422)
    const tooLong = await api('/api/instance-settings', {
      method: 'PATCH',
      body: JSON.stringify({ pauseLimitMinutes: 0 }),
    })
    expect(tooLong.status).toBe(422)
  })

  it('keeps the generated instance secret in D1 when AIRKINO_SECRET is unset [spec: admin/instance-secret-stored]', async () => {
    const testEnv = rawEnv({ PUBLIC_APP_ORIGIN: 'https://airkino.test', AIRKINO_SECRET: '' })
    const authSecret = await derivedAuthSecret(testEnv, 'https://airkino.test')
    expect(authSecret).not.toBe(TEST_AUTH_SECRET)
    const row = await env.DB.prepare(`SELECT value FROM site_settings WHERE key = 'instance_secret'`).first<{
      value: string
    }>()
    expect(JSON.parse(row?.value ?? 'null')).toMatch(/^[0-9a-f]{64}$/)
    expect(await derivedAuthSecret(testEnv, 'https://airkino.test')).toBe(authSecret)
  })
})
