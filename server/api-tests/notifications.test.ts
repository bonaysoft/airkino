import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { createDeps } from '@server/composition'
import { deliverNotification } from '@server/usecases/notifications'
import type { MemberNotificationSettings, NotificationChannel, NotificationRoutes } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

afterEach(() => vi.unstubAllGlobals())

type Session = { userId: string; cookie: string }

function api(path: string, session: Session, init: RequestInit & { contentType?: string } = {}) {
  const headers = new Headers(init.headers)
  headers.set('cookie', session.cookie)
  if (init.body) headers.set('content-type', init.contentType ?? 'application/json')
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), env)
}

async function signIn(name: string, role: 'user' | 'admin'): Promise<Session> {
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

/** Captures what the notifier sends, answering each service like it accepted the message. */
function captureFetch(answer: (url: string) => Response = () => Response.json({ ok: true })) {
  const calls: Array<{ url: string; body: unknown }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input)
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
      return answer(url)
    }),
  )
  return calls
}

describe('Admin › Notifications', () => {
  it('sends a test through a configured Telegram channel [spec: notifications/channel-test]', async () => {
    const admin = await signIn('Admin', 'admin')
    const created = await api('/api/notifications/channels', admin, {
      method: 'POST',
      body: JSON.stringify({
        kind: 'telegram',
        label: 'Airkino 管理群',
        config: { botToken: '1:abc', chatId: '-1001' },
        language: 'zh',
      }),
    })
    expect(created.status).toBe(201)
    const channel = (await created.json()) as NotificationChannel
    expect(created.headers.get('location')).toBe(`/api/notifications/channels/${channel.id}`)

    const calls = captureFetch()
    const tested = await api(`/api/notifications/channels/${channel.id}/tests`, admin, { method: 'POST' })
    expect(await tested.json()).toEqual({ ok: true, error: null })
    expect(calls).toEqual([
      {
        url: 'https://api.telegram.org/bot1:abc/sendMessage',
        body: { chat_id: '-1001', text: 'Airkino 测试通知\n这条渠道可以正常收到 Airkino 的通知。' },
      },
    ])
    const listed = (await (await api('/api/notifications/channels', admin)).json()) as { items: NotificationChannel[] }
    expect(listed.items.find((item) => item.id === channel.id)).toMatchObject({ lastError: null })
    expect(listed.items.find((item) => item.id === channel.id)?.lastSentAt).not.toBeNull()

    captureFetch(() => Response.json({ ok: false, description: 'Unauthorized' }, { status: 401 }))
    const refused = await api(`/api/notifications/channels/${channel.id}/tests`, admin, { method: 'POST' })
    expect(await refused.json()).toEqual({ ok: false, error: 'Telegram answered HTTP 401: Unauthorized' })

    const incomplete = await api('/api/notifications/channels', admin, {
      method: 'POST',
      body: JSON.stringify({ kind: 'telegram', label: 'x', config: { botToken: '1:abc' }, language: 'zh' }),
    })
    expect(incomplete.status).toBe(400)

    const renamed = await api(`/api/notifications/channels/${channel.id}`, admin, {
      method: 'PATCH',
      contentType: 'application/merge-patch+json',
      body: JSON.stringify({ label: '管理群' }),
    })
    expect(await renamed.json()).toMatchObject({
      label: '管理群',
      lastError: 'Telegram answered HTTP 401: Unauthorized',
    })
    expect((await api(`/api/notifications/channels/${channel.id}`, admin, { method: 'DELETE' })).status).toBe(204)
    expect((await api(`/api/notifications/channels/${channel.id}/tests`, admin, { method: 'POST' })).status).toBe(404)
  })

  it('keeps the matrix, and stops an unchecked event [spec: notifications/matrix-unchecked]', async () => {
    const admin = await signIn('Admin', 'admin')
    const created = await api('/api/notifications/channels', admin, {
      method: 'POST',
      body: JSON.stringify({
        kind: 'discord',
        label: 'Discord',
        config: { url: 'https://discord.test/x' },
        language: 'en',
      }),
    })
    const channel = (await created.json()) as NotificationChannel
    const routes = (await (await api('/api/notifications/routes', admin)).json()) as NotificationRoutes
    const pending = routes.routes.find((route) => route.event === 'request-pending')
    expect(pending?.targets).toContain(channel.id)

    const unchecked = await api(`/api/notifications/routes/request-pending/${channel.id}`, admin, {
      method: 'PUT',
      body: JSON.stringify({ enabled: false }),
    })
    expect(unchecked.status).toBe(200)
    const saved = (await (await api('/api/notifications/routes', admin)).json()) as NotificationRoutes
    expect(saved.routes.find((route) => route.event === 'request-pending')?.targets).not.toContain(channel.id)

    const refused = await api('/api/notifications/routes/health/requester', admin, {
      method: 'PUT',
      body: JSON.stringify({ enabled: true }),
    })
    expect(refused.status).toBe(409)
    await api(`/api/notifications/channels/${channel.id}`, admin, { method: 'DELETE' })
  })

  it('is for administrators only, while members keep their own channel [spec: notifications/admin-only]', async () => {
    const member = await signIn('Bob', 'user')
    expect((await api('/api/notifications/channels', member)).status).toBe(403)
    expect((await api('/api/notifications/routes', member)).status).toBe(403)
    const own = await api('/api/me/notification-channel', member)
    expect(await own.json()).toEqual({
      channel: null,
      events: ['request-completed', 'request-rejected', 'new-episode', 'download-failed'],
    })
  })
})

describe('Settings › Notifications', () => {
  it("sends a declined request, with the reason, to the requester's channel [spec: notifications/requester-declined]", async () => {
    const admin = await signIn('Admin', 'admin')
    const alice = await signIn('Alice', 'user')
    const bound = await api('/api/me/notification-channel', alice, {
      method: 'PUT',
      body: JSON.stringify({
        kind: 'ntfy',
        config: { topic: 'alice-airkino' },
        language: 'zh',
        events: ['request-rejected', 'request-completed'],
      }),
    })
    const settings = (await bound.json()) as MemberNotificationSettings
    expect(settings).toMatchObject({ channel: { kind: 'ntfy' }, events: ['request-completed', 'request-rejected'] })

    const requestId = crypto.randomUUID()
    await env.DB.prepare(
      `INSERT INTO requests (id, requested_by_user_id, media_key, season_number, status, display_json, created_at, updated_at)
       VALUES (?, ?, 'tmdb:movie:45745', NULL, 'pending', ?, 1, 1)`,
    )
      .bind(requestId, alice.userId, JSON.stringify({ title: 'Sintel', year: '2010', imageUrl: null }))
      .run()
    const rejected = await api(`/api/requests/${requestId}/rejection`, admin, {
      method: 'PUT',
      body: JSON.stringify({ reason: '画质不够好' }),
    })
    expect(rejected.status).toBe(200)

    const delivery = await env.DB.prepare(`SELECT id, event, status FROM notification_deliveries WHERE channel_id = ?`)
      .bind(settings.channel?.id)
      .first<{ id: string; event: string; status: string }>()
    expect(delivery).toMatchObject({ event: 'request-rejected', status: 'pending' })

    const calls = captureFetch()
    await deliverNotification(createDeps(env), delivery?.id as string)
    expect(calls).toEqual([
      {
        url: 'https://ntfy.sh/',
        body: { topic: 'alice-airkino', title: '请求被拒绝', message: '《Sintel》的请求被拒绝了：画质不够好' },
      },
    ])
    const after = (await (await api('/api/me/notification-channel', alice)).json()) as MemberNotificationSettings
    expect(after.channel?.sentToday).toBe(1)

    captureFetch()
    const tested = await api('/api/me/notification-channel/tests', alice, { method: 'POST' })
    expect(await tested.json()).toEqual({ ok: true, error: null })
    const invalid = await api('/api/me/notification-channel', alice, {
      method: 'PUT',
      body: JSON.stringify({ kind: 'email', config: { email: 'nope' }, language: 'zh', events: [] }),
    })
    expect(invalid.status).toBe(400)
    expect((await api('/api/me/notification-channel', alice, { method: 'DELETE' })).status).toBe(204)
    expect(
      ((await (await api('/api/me/notification-channel', alice)).json()) as MemberNotificationSettings).channel,
    ).toBe(null)
  })
})
