import { createExecutionContext, env } from 'cloudflare:test'
import { app } from '@server/app'
import { hashSecret } from '@server/usecases/identity'
import worker from '@server/worker'
import type { MemberDetail, MemberSummary } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedProLicense } from './pro-license'
import { SESSION_COOKIE } from './sessions'

// These tests exercise what Community limits, so they run on Pro (ADR 0010).
beforeEach(seedProLicense)

const ORIGIN = 'https://airkino.test'
const ADMIN = { name: 'Saltbo', email: 'admin@airkino.test', password: 'orbit-lamp-77' }
const MEMBER = { name: 'Mama', email: 'mama@airkino.test', password: 'mama-own-pass-1' }
const DAY = 24 * 60 * 60 * 1000
const STREMIO_TOKEN = 'memberStremioToken_0123456789abcdefghijklmn'
const jellyfinEnv = { ...env, CONNECTOR_CREDENTIALS_SECRET: '0123456789abcdef0123456789abcdef' }

function request(path: string, init: RequestInit & { cookie?: string } = {}) {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init.cookie) headers.set('cookie', init.cookie)
  if (init.method && init.method !== 'GET' && !headers.has('origin')) headers.set('origin', ORIGIN)
  return app.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers, redirect: 'manual' }), env)
}

function post(path: string, body: unknown, cookie?: string) {
  return request(path, { method: 'POST', body: JSON.stringify(body), cookie })
}

function patchMember(userId: string, body: unknown, cookie: string) {
  return request(`/api/members/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/merge-patch+json' },
    cookie,
  })
}

function cookieFrom(response: Response): string {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`${SESSION_COOKIE}=`))
  if (!cookie) throw new Error(`No session cookie in ${response.status} response`)
  return cookie.split(';')[0] as string
}

function signIn(email: string, password: string) {
  return post('/auth/sign-in/email', { email, password })
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
}

/** TMDB answers every film with a title; nothing else is reachable. */
async function tmdb(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL((input instanceof Request ? input : new Request(input, init)).url)
  if (url.hostname === 'api.themoviedb.org' && url.pathname.includes('/genre/')) return json({ genres: [] })
  const movie = url.hostname === 'api.themoviedb.org' && url.pathname.match(/^\/3\/movie\/(\d+)$/)
  if (movie) return json({ id: Number(movie[1]), title: `Film ${movie[1]}`, release_date: '2026-03-01' })
  return new Response(null, { status: 404 })
}

/** A fresh library: its administrator, and a member who chose their own password. */
async function library() {
  const admin = cookieFrom(await post('/auth/setup', ADMIN))
  const created = await post(
    '/auth/admin/create-user',
    { name: MEMBER.name, email: MEMBER.email, password: 'initial-pass-1', role: 'user' },
    admin,
  )
  expect(created.status).toBe(200)
  const memberId = ((await created.json()) as { user: { id: string } }).user.id
  const initial = cookieFrom(await signIn(MEMBER.email, 'initial-pass-1'))
  expect((await post('/auth/password/choose', { password: MEMBER.password }, initial)).status).toBe(204)
  const member = cookieFrom(await signIn(MEMBER.email, MEMBER.password))
  return { admin, member, memberId }
}

async function requestFilm(cookie: string, tmdbId: number) {
  return post('/api/requests', { mediaKey: `tmdb:movie:${tmdbId}` }, cookie)
}

describe('members API', () => {
  beforeEach(async () => {
    vi.stubGlobal('fetch', tmdb)
    const now = new Date().toISOString()
    await env.DB.prepare(
      `INSERT INTO media_sources
        (id, description, kind, credentials_json, options_json, enabled, health_status, created_at, updated_at)
       VALUES (?, 'TMDB', 'tmdb', '{"apiKey":"tmdb-test"}', '{"language":"en-US"}', 1, 'online', ?, ?)`,
    )
      .bind(crypto.randomUUID(), now, now)
      .run()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('lists members with their policy and this month, and only administrators may [spec: users/list]', async () => {
    const { admin, member, memberId } = await library()
    expect((await requestFilm(member, 9001)).status).toBe(201)

    const listed = await request('/api/members', { cookie: admin })
    expect(listed.status).toBe(200)
    const { items } = (await listed.json()) as { items: MemberSummary[] }
    expect(items.map((item) => [item.name, item.role, item.autoApprove, item.monthRequests])).toEqual([
      ['Saltbo', 'admin', true, 0],
      // A member the administrator adds starts with auto-approval on.
      ['Mama', 'user', true, 1],
    ])

    const detail = (await (await request(`/api/members/${memberId}`, { cookie: admin })).json()) as MemberDetail
    expect(detail).toMatchObject({
      email: MEMBER.email,
      monthRequests: 1,
      monthWatched: 0,
      watching: null,
      recentRequests: [{ mediaKey: 'tmdb:movie:9001', title: 'Film 9001' }],
      weeklyQuotas: { movie: null, tv: null, music: null, book: null },
    })
    expect(detail.devices).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'browser' })]))

    expect((await request('/api/members', { cookie: member })).status).toBe(403)
    expect((await patchMember(memberId, { autoApprove: true }, member)).status).toBe(403)
  })

  it('a member without auto-approval waits for an administrator [spec: users/auto-approve]', async () => {
    const { admin, member, memberId } = await library()

    // Auto-approval is on for a new member.
    expect(await (await requestFilm(member, 9001)).json()).toMatchObject({ status: 'approved' })

    const off = await patchMember(memberId, { autoApprove: false }, admin)
    expect(off.status).toBe(200)
    expect(await off.json()).toMatchObject({ autoApprove: false })
    expect(await (await requestFilm(member, 9002)).json()).toMatchObject({ status: 'pending' })
  })

  it('refuses a request beyond the weekly quota, saying why and when another fits [spec: users/weekly-quota]', async () => {
    const { admin, member, memberId } = await library()
    const set = await patchMember(memberId, { weeklyQuotas: { movie: 2 } }, admin)
    expect(await set.json()).toMatchObject({ weeklyQuotas: { movie: 2, tv: null, music: null, book: null } })

    const first = Date.now()
    expect((await requestFilm(member, 9001)).status).toBe(201)
    expect((await requestFilm(member, 9002)).status).toBe(201)
    const refused = await requestFilm(member, 9003)
    expect(refused.status).toBe(429)
    const problem = (await refused.json()) as { type: string; detail: string; limit: number; retryAt: string }
    expect(problem).toMatchObject({
      type: expect.stringContaining('/problems/request-quota-exceeded'),
      kind: 'movie',
      limit: 2,
      detail: expect.stringContaining('2 movie requests for this week'),
    })
    expect(Date.parse(problem.retryAt)).toBeGreaterThanOrEqual(first + 7 * DAY)
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan((6 * DAY) / 1000)

    // The member's own policy says the quota is used up and when the next request fits, before they ask.
    const own = (await (await request('/api/request-policy', { cookie: member })).json()) as {
      weeklyQuotas: Record<string, { limit: number; remaining: number; retryAt: string | null }>
    }
    expect(own.weeklyQuotas).toEqual({ movie: { limit: 2, remaining: 0, retryAt: problem.retryAt } })

    // Other kinds have their own quota, and administrators have none.
    expect((await post('/api/requests', { mediaKey: 'tmdb:movie:9003' }, admin)).status).toBe(201)
    expect(await (await patchMember(memberId, { weeklyQuotas: { movie: null } }, admin)).json()).toMatchObject({
      weeklyQuotas: { movie: null },
    })
    expect((await requestFilm(member, 9003)).status).toBe(201)
  })

  it('makes a member an administrator and back, but not oneself [spec: users/role]', async () => {
    const { admin, member, memberId } = await library()
    const adminId = ((await (await request('/auth/session', { cookie: admin })).json()) as { user: { id: string } })
      .user.id

    expect(await (await patchMember(memberId, { role: 'admin' }, admin)).json()).toMatchObject({
      role: 'admin',
      autoApprove: true,
    })
    expect((await request('/api/members', { cookie: member })).status).toBe(200)

    expect(await (await patchMember(memberId, { role: 'user' }, admin)).json()).toMatchObject({ role: 'user' })
    expect((await request('/api/members', { cookie: member })).status).toBe(403)

    const self = await patchMember(adminId, { role: 'user' }, admin)
    expect(self.status).toBe(409)
    expect((await request(`/api/members/${adminId}`, { method: 'DELETE', cookie: admin })).status).toBe(409)
  })

  it('a removed member cannot sign in, and their data is kept 30 days [spec: users/remove]', async () => {
    const { admin, member, memberId } = await library()
    expect((await requestFilm(member, 9001)).status).toBe(201)
    const appPassword = (await (await post('/api/app-passwords', { name: 'Living room TV' }, member)).json()) as {
      password: string
    }
    await env.DB.prepare('INSERT INTO stremio_tokens (user_id, token_id, token_hash, created_at) VALUES (?, ?, ?, ?)')
      .bind(memberId, 'token-1', await hashSecret(STREMIO_TOKEN), Date.now())
      .run()
    expect((await jellyfinSignIn(MEMBER.name, appPassword.password)).status).toBe(200)
    expect((await stremioManifest()).status).toBe(200)

    expect((await request(`/api/members/${memberId}`, { method: 'DELETE', cookie: admin })).status).toBe(204)

    expect((await request('/api/library/states', { cookie: member })).status).toBe(401)
    const refused = await signIn(MEMBER.email, MEMBER.password)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ code: 'BANNED_USER' })
    expect((await jellyfinSignIn(MEMBER.name, appPassword.password)).status).toBe(401)
    expect((await stremioManifest()).status).not.toBe(200)
    const { items } = (await (await request('/api/members', { cookie: admin })).json()) as { items: MemberSummary[] }
    expect(items.map((item) => item.name)).toEqual(['Saltbo'])
    expect((await request(`/api/members/${memberId}`, { cookie: admin })).status).toBe(404)

    // Their data stays until the purge after 30 days.
    const kept = () =>
      env.DB.prepare('SELECT count(*) AS n FROM requests WHERE requested_by_user_id = ?').bind(memberId).first('n')
    await runSixHourly(Date.now() + 29 * DAY)
    expect(await kept()).toBe(1)
    await runSixHourly(Date.now() + 31 * DAY)
    expect(await kept()).toBe(0)
    expect(await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(memberId).first()).toBeNull()
  })
})

function jellyfinSignIn(username: string, password: string) {
  return worker.fetch(
    new Request(`${ORIGIN}/jellyfin/Users/AuthenticateByName`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Emby-Authorization': 'MediaBrowser Client="Infuse", Device="tv", DeviceId="tv", Version="8.0"',
      },
      body: JSON.stringify({ Username: username, Pw: password }),
    }),
    jellyfinEnv,
    createExecutionContext(),
  )
}

function stremioManifest() {
  return app.fetch(new Request(`${ORIGIN}/stremio/${STREMIO_TOKEN}/manifest.json`), env)
}

/** Runs the six-hourly scheduled work as if it were `at`. */
async function runSixHourly(at: number) {
  vi.useFakeTimers({ now: at, toFake: ['Date'] })
  try {
    const waits: Promise<unknown>[] = []
    await worker.scheduled({ cron: '0 */6 * * *', scheduledTime: at, noRetry() {} } as ScheduledController, env, {
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
      passThroughOnException() {},
    } as never)
    await Promise.allSettled(waits)
  } finally {
    vi.useRealTimers()
  }
}
