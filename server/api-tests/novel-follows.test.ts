import { env } from 'cloudflare:test'
import { resetMetadataCloudListings } from '@server/adapters/gateways/metadata-cloud'
import { app } from '@server/app'
import { createDeps } from '@server/composition'
import { checkFollowedNovels } from '@server/usecases/novel-follows'
import type { NovelFollow } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedProLicense } from './pro-license'
import { sessionCookie, sessionInsert } from './sessions'

beforeEach(seedProLicense)
beforeEach(resetMetadataCloudListings)
afterEach(async () => {
  vi.unstubAllGlobals()
  await env.DB.prepare("DELETE FROM metadata_addons WHERE id = 'daosearch'").run()
})

const AIRMETA = 'https://metadata.airkino.test'
const ORIGIN = 'https://airkino.test'
const HOUR = 60 * 60 * 1000
// Past the follow's own instant, which comes a few milliseconds after `start`.
const MINUTE = 60 * 1000
const testEnv = {
  ...env,
  AIRMETA_ORIGIN: AIRMETA,
  connectorCredentialsSecret: '0123456789abcdef0123456789abcdef',
}

type Session = { userId: string; cookie: string }

function api(path: string, session: Session, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('cookie', session.cookie)
  if (init.body) headers.set('content-type', 'application/json')
  return app.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers }), testEnv)
}

async function signIn(name: string, role: 'user' | 'admin' = 'user'): Promise<Session> {
  const userId = crypto.randomUUID()
  const token = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, ?, ?, 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
    ).bind(userId, name, role, `subject-${userId}`, now, Date.now(), Date.now()),
    sessionInsert(env.DB, userId, token),
  ])
  return { userId, cookie: await sessionCookie(token) }
}

/**
 * A fake DaoSearch describing one 起点 novel and a fake AirMeta serving its chapter directory, both
 * of which the test moves on. `reads` records what AirMeta was asked for.
 */
function fakeSources(id: string) {
  const state = { status: 'ongoing', chapters: 2 }
  const chapters = () => ({
    chapters: Array.from({ length: state.chapters }, (_, index) => ({
      id: `c${index + 1}`,
      title: `第${index + 1}章`,
    })),
  })
  const reads: string[] = []
  const answer = (path: string) => {
    reads.push(path)
    return path === `/v1/qidian/novels/${id}/chapters` ? chapters() : null
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input))
      if (url.href === `https://daosearch.io/api/v1/books/qidian/${id}`) {
        return Response.json({
          data: {
            source: 'qidian',
            source_book_id: id,
            url: `https://daosearch.io/books/qidian/${id}`,
            title: { zh: '诡秘之主', en: 'Lord of Mysteries' },
            author: { zh: '爱潜水的乌贼', en: null },
            status: state.status,
          },
        })
      }
      if (url.origin !== AIRMETA) return Response.json({ ok: true })
      if (url.pathname === '/v1/providers') return Response.json({ providers: [{ id: 'qidian' }, { id: 'jjwxc' }] })
      if (url.pathname === '/v1/batch') {
        const { requests } = JSON.parse(String(init?.body)) as { requests: Array<{ path: string }> }
        return Response.json({
          responses: requests.map(({ path }) => {
            const body = answer(path)
            return body ? { status: 200, body } : { status: 404, body: null }
          }),
        })
      }
      const body = answer(url.pathname)
      return body ? Response.json(body) : new Response(null, { status: 404 })
    }),
  )
  return { state, reads }
}

/** An administrator turns DaoSearch on with their own key, which Novels needs. */
async function turnOnDaoSearch() {
  const admin = await signIn('Admin', 'admin')
  const saved = await app.fetch(
    new Request(`${ORIGIN}/api/metadata/addons/daosearch`, {
      method: 'PATCH',
      headers: { cookie: admin.cookie, 'content-type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: true, apiKey: 'dao-test-5678' }),
    }),
    testEnv,
  )
  expect(saved.status).toBe(200)
}

async function bindChannel(session: Session, topic: string) {
  const bound = await api('/api/me/notification-channel', session, {
    method: 'PUT',
    body: JSON.stringify({
      kind: 'ntfy',
      config: { topic },
      language: 'zh',
      events: ['new-chapter', 'novel-finished'],
    }),
  })
  expect(bound.status).toBe(200)
}

async function deliveries(userId: string) {
  const { results } = await env.DB.prepare(
    `SELECT d.event, d.payload FROM notification_deliveries d
     JOIN notification_channels c ON c.id = d.channel_id WHERE c.user_id = ? ORDER BY d.created_at, d.id`,
  )
    .bind(userId)
    .all<{ event: string; payload: string }>()
  return results.map((row) => ({ event: row.event, payload: JSON.parse(row.payload) }))
}

async function follows(session: Session) {
  return ((await (await api('/api/novel-follows', session)).json()) as { items: NovelFollow[] }).items
}

describe('Following a novel', () => {
  it('tells its followers of new chapters once per check, at most hourly [spec: novels/follow-new-chapters]', async () => {
    const id = String(1_000_000 + Math.floor(Math.random() * 1_000_000))
    const key = `qidian:novel:${id}`
    const airmeta = fakeSources(id)
    await turnOnDaoSearch()
    const alice = await signIn('Alice')
    const bob = await signIn('Bob')
    await bindChannel(alice, `alice-${id}`)
    await bindChannel(bob, `bob-${id}`)
    const start = Date.now()

    const followed = await api(`/api/novel-follows/${key}`, alice, { method: 'PUT' })
    expect(followed.status).toBe(200)
    expect(await followed.json()).toMatchObject({ mediaKey: key, title: '诡秘之主', newChapters: 0, endedAt: null })
    expect((await api(`/api/novel-follows/${key}`, bob, { method: 'PUT' })).status).toBe(200)

    const deps = createDeps(testEnv)
    // Within the hour of the first follow, the novel is not read again.
    airmeta.state.chapters = 5
    airmeta.reads.length = 0
    await checkFollowedNovels(deps, ORIGIN, start + HOUR / 2)
    expect(airmeta.reads).toEqual([])
    expect(await deliveries(alice.userId)).toEqual([])

    // An hour on, three chapters have appeared: each follower is told once.
    await checkFollowedNovels(deps, ORIGIN, start + HOUR + MINUTE)
    const told = {
      event: 'new-chapter',
      payload: { title: '诡秘之主', count: 3, chapter: '第5章', link: `${ORIGIN}/novels/qidian-${id}` },
    }
    expect(await deliveries(alice.userId)).toEqual([told])
    expect(await deliveries(bob.userId)).toEqual([told])
    expect((await follows(alice)).find((item) => item.mediaKey === key)?.newChapters).toBe(3)

    // A check that finds nothing new tells nobody.
    await checkFollowedNovels(deps, ORIGIN, start + 2 * HOUR + 2 * MINUTE)
    expect(await deliveries(alice.userId)).toHaveLength(1)

    // Opening the novel clears its new chapters.
    expect((await api(`/api/novel-follows/${key}/seen`, alice, { method: 'POST' })).status).toBe(204)
    expect((await follows(alice)).find((item) => item.mediaKey === key)?.newChapters).toBe(0)
    expect((await follows(bob)).find((item) => item.mediaKey === key)?.newChapters).toBe(3)

    // Unfollowing removes it, and a novel nobody follows is no longer read.
    expect((await api(`/api/novel-follows/${key}`, alice, { method: 'DELETE' })).status).toBe(204)
    expect((await follows(alice)).some((item) => item.mediaKey === key)).toBe(false)
    expect((await api(`/api/novel-follows/${key}`, alice, { method: 'DELETE' })).status).toBe(404)
    expect((await api(`/api/novel-follows/${key}`, bob, { method: 'DELETE' })).status).toBe(204)
    airmeta.reads.length = 0
    await checkFollowedNovels(deps, ORIGIN, start + 4 * HOUR)
    expect(airmeta.reads).toEqual([])
  })

  it('tells once when the novel is finished and ends the follow [spec: novels/follow-ends-when-finished]', async () => {
    const id = String(2_000_000 + Math.floor(Math.random() * 1_000_000))
    const key = `qidian:novel:${id}`
    const airmeta = fakeSources(id)
    await turnOnDaoSearch()
    const carol = await signIn('Carol')
    await bindChannel(carol, `carol-${id}`)
    const start = Date.now()
    expect((await api(`/api/novel-follows/${key}`, carol, { method: 'PUT' })).status).toBe(200)

    const deps = createDeps(testEnv)
    airmeta.state.chapters = 3
    airmeta.state.status = 'completed'
    await checkFollowedNovels(deps, ORIGIN, start + HOUR + MINUTE)
    expect(await deliveries(carol.userId)).toEqual([
      {
        event: 'novel-finished',
        payload: { title: '诡秘之主', count: 1, chapter: '第3章', link: `${ORIGIN}/novels/qidian-${id}` },
      },
    ])
    const [ended] = (await follows(carol)).filter((item) => item.mediaKey === key)
    expect(ended).toMatchObject({ newChapters: 1, endedAt: expect.any(String) })

    // Later checks neither read the novel nor tell anyone again.
    airmeta.reads.length = 0
    await checkFollowedNovels(deps, ORIGIN, start + 3 * HOUR)
    expect(airmeta.reads).toEqual([])
    expect(await deliveries(carol.userId)).toHaveLength(1)

    // A finished novel cannot be followed again; the ended follow can be removed.
    const refused = await api(`/api/novel-follows/${key}`, carol, { method: 'PUT' })
    expect(refused.status).toBe(409)
    expect((await api(`/api/novel-follows/${key}`, carol, { method: 'DELETE' })).status).toBe(204)
    expect(await follows(carol)).toEqual([])
  })
})
