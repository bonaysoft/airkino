import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { describe, expect, it } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

const ORIGIN = 'https://airkino.test'

type Session = { userId: string; cookie: string }

function api(path: string, session: Session, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('cookie', session.cookie)
  if (init.body) {
    headers.set('content-type', 'application/json')
    headers.set('origin', ORIGIN)
  }
  return app.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers }), env)
}

async function signIn(name: string): Promise<Session> {
  const userId = crypto.randomUUID()
  const token = crypto.randomUUID()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, role, disabled, created_at, updated_at)
       VALUES (?, ?, 'user', 0, ?, ?)`,
    ).bind(userId, name, Date.now(), Date.now()),
    sessionInsert(env.DB, userId, token),
  ])
  return { userId, cookie: await sessionCookie(token) }
}

async function create(session: Session, path: string, names: string[]) {
  for (const name of names) {
    const body = path === '/api/playlists' ? { name, titles: [] } : { name }
    expect((await api(path, session, { method: 'POST', body: JSON.stringify(body) })).status).toBe(201)
  }
}

describe('collections a member grows', () => {
  it('pages playlists by name, with links to the pages beside it', async () => {
    const member = await signIn('Pager')
    await create(member, '/api/playlists', ['Cello', 'Alto', 'Bass'])
    const second = await api('/api/playlists?orderBy=name%20asc&page=2&pageSize=2', member)
    expect(second.status).toBe(200)
    expect(second.headers.get('Link')).toContain('page=1&pageSize=2>; rel="prev"')
    expect(second.headers.get('Link')).not.toContain('rel="next"')
    expect(await second.json()).toMatchObject({
      items: [expect.objectContaining({ name: 'Cello' })],
      pagination: { page: 2, pageSize: 2, totalItems: 3, totalPages: 2 },
    })
    const first = await api('/api/playlists?orderBy=name%20asc&pageSize=2', member)
    expect(first.headers.get('Link')).toContain('pageSize=2&page=2>; rel="next"')
    expect(((await first.json()) as { items: Array<{ name: string }> }).items.map((item) => item.name)).toEqual([
      'Alto',
      'Bass',
    ])
    const music = (await (await api('/api/playlists?kind=music', member)).json()) as { pagination: unknown }
    expect(music.pagination).toMatchObject({ totalItems: 0 })
    expect((await api('/api/playlists?pageSize=101', member)).status).toBe(422)
  })

  it('pages app passwords', async () => {
    const member = await signIn('Keys')
    await create(member, '/api/app-passwords', ['TV', 'Phone', 'Tablet'])
    const second = await api('/api/app-passwords?page=2&pageSize=2', member)
    expect(second.headers.get('Link')).toContain('page=1&pageSize=2>; rel="prev"')
    expect(await second.json()).toMatchObject({
      items: [expect.objectContaining({ name: expect.any(String) })],
      pagination: { page: 2, pageSize: 2, totalItems: 3, totalPages: 2 },
    })
  })
})
