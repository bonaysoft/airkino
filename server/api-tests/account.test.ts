import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { describe, expect, it } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

function request(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), env)
}

/** A member with two sessions, as if signed in on two devices. */
async function memberOnTwoDevices(): Promise<[string, string]> {
  const id = `user-${crypto.randomUUID()}`
  const [laptop, phone] = [crypto.randomUUID(), crypto.randomUUID()]
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, created_at, updated_at)
       VALUES (?, 'Member', ?, 'user', 0, ?, ?)`,
    ).bind(id, `${id}@airkino.test`, now, now),
    sessionInsert(env.DB, id, laptop),
    sessionInsert(env.DB, id, phone),
  ])
  return [await sessionCookie(laptop), await sessionCookie(phone)]
}

async function sessionLanguage(cookie: string) {
  const response = await request('/auth/session', { cookie })
  return ((await response.json()) as { user: { interfaceLanguage: string | null } }).user.interfaceLanguage
}

describe('Settings › Account › Interface language', () => {
  it('keeps the chosen interface language on the account, so another device opens in it too [spec: settings/interface-language-account]', async () => {
    const [laptop, phone] = await memberOnTwoDevices()
    // No choice yet: each browser follows its own language.
    expect(await sessionLanguage(phone)).toBeNull()
    expect(await (await request('/api/me/interface-language', { cookie: laptop })).json()).toEqual({ language: null })

    const chosen = await request('/api/me/interface-language', {
      method: 'PUT',
      cookie: laptop,
      body: JSON.stringify({ language: 'zh-CN' }),
    })
    expect(chosen.status).toBe(200)
    expect(await chosen.json()).toEqual({ language: 'zh-CN' })
    expect(await sessionLanguage(phone)).toBe('zh-CN')
    expect(await (await request('/api/me/interface-language', { cookie: phone })).json()).toEqual({
      language: 'zh-CN',
    })

    // Only the interface's languages are accepted; Better Auth's own update cannot set it either.
    const unsupported = await request('/api/me/interface-language', {
      method: 'PUT',
      cookie: laptop,
      body: JSON.stringify({ language: 'fr-FR' }),
    })
    expect(unsupported.status).toBe(422)
    await request('/auth/update-user', {
      method: 'POST',
      cookie: laptop,
      headers: { origin: 'https://airkino.test' },
      body: JSON.stringify({ interfaceLanguage: 'en-US' }),
    })
    expect(await sessionLanguage(phone)).toBe('zh-CN')

    // Following the browser again clears the choice.
    await request('/api/me/interface-language', {
      method: 'PUT',
      cookie: phone,
      body: JSON.stringify({ language: null }),
    })
    expect(await sessionLanguage(laptop)).toBeNull()
  })

  it('needs a signed-in member', async () => {
    const response = await request('/api/me/interface-language', {
      method: 'PUT',
      body: JSON.stringify({ language: 'en-US' }),
    })
    expect(response.status).toBe(401)
  })
})
