import { env } from 'cloudflare:test'
import { app } from '@server/app'
import type { BackgroundTaskMessage } from '@server/usecases/background-tasks'
import worker from '@server/worker'
import { backgroundTaskCollectionSchema, backgroundTaskRunSchema } from '@shared/background-tasks'
import { expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

async function signIn(role: 'admin' | 'user') {
  const userId = crypto.randomUUID()
  const token = crypto.randomUUID()
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, ?, ?, 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
    ).bind(userId, role, role, userId, new Date(now).toISOString(), now, now),
    sessionInsert(env.DB, userId, token),
  ])
  return sessionCookie(token)
}

it('authorizes, deduplicates, and records manual task runs [spec: admin/background-tasks]', async () => {
  const send = vi
    .fn<(message: BackgroundTaskMessage) => Promise<QueueSendResponse>>()
    .mockResolvedValue({ metadata: { metrics: { backlogCount: 1, backlogBytes: 1 } } })
  const testEnv = { ...env, MEDIA_DOWNLOAD_DISPATCH: { ...env.MEDIA_DOWNLOAD_DISPATCH, send } }
  const path = '/api/background-tasks'
  const taskId = 'probe-indexers'
  const runPath = `${path}/${taskId}/runs`
  const [admin, member] = await Promise.all([signIn('admin'), signIn('user')])
  const api = (path: string, cookie: string, method = 'GET') =>
    app.fetch(new Request(`https://airkino.test${path}`, { method, headers: { cookie } }), testEnv)
  const readTask = async () => {
    const response = await api(path, admin)
    expect(response.status).toBe(200)
    return backgroundTaskCollectionSchema.parse(await response.json()).items.find((item) => item.id === taskId)
  }

  expect((await api(path, member)).status).toBe(403)
  expect((await api(runPath, member, 'POST')).status).toBe(403)
  expect((await api(`${path}/unknown/runs`, admin, 'POST')).status).toBe(404)
  const initial = await readTask()
  expect(initial?.run).toBeNull()

  const attempts = await Promise.all([api(runPath, admin, 'POST'), api(runPath, admin, 'POST')])
  expect(attempts.map((response) => response.status).sort()).toEqual([202, 409])
  expect(send).toHaveBeenCalledTimes(1)
  const accepted = attempts.find((response) => response.status === 202)
  const run = backgroundTaskRunSchema.parse(await accepted?.json())
  expect((await readTask())?.run).toMatchObject({ id: run.id, status: 'queued' })
  const ack = vi.fn()
  const message = send.mock.calls[0][0]
  const batch = { messages: [{ body: message, ack }] } as unknown as Parameters<typeof worker.queue>[0]
  await worker.queue(batch, testEnv)
  await worker.queue(batch, testEnv)
  expect(ack).toHaveBeenCalledTimes(2)
  const completed = await readTask()
  expect(completed?.run).toMatchObject({ id: run.id, status: 'succeeded', trigger: 'manual', failure: null })
  expect(completed?.schedules.map(({ intervalMinutes }) => intervalMinutes)).toEqual([30])
})

it('reports a dispatch failure and allows another attempt', async () => {
  const admin = await signIn('admin')
  const path = 'https://airkino.test/api/background-tasks'
  const send = vi.fn().mockRejectedValueOnce(new Error('queue unavailable')).mockResolvedValue(undefined)
  const testEnv = { ...env, MEDIA_DOWNLOAD_DISPATCH: { ...env.MEDIA_DOWNLOAD_DISPATCH, send } }
  const run = () =>
    app.fetch(
      new Request(`${path}/expire-torrent-snapshots/runs`, {
        method: 'POST',
        headers: { cookie: admin },
      }),
      testEnv,
    )
  expect((await run()).status).toBe(503)
  const response = await app.fetch(new Request(path, { headers: { cookie: admin } }), testEnv)
  expect(
    backgroundTaskCollectionSchema
      .parse(await response.json())
      .items.find(({ id }) => id === 'expire-torrent-snapshots')?.run,
  ).toMatchObject({ status: 'failed', failure: 'dispatch' })
  expect((await run()).status).toBe(202)
})
