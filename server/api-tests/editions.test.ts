import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeCloud, type FakeCloud } from '../../scripts/fake-cloud/cloud'
import { nodeKey, nodeProof } from './node-session'
import { sessionCookie, sessionInsert } from './sessions'

const ORIGIN = 'https://airkino.test'
const CLOUD = 'https://cloud.test'
/** Stands the cloud double in for the built-in origin (CLOUD_ORIGIN is a test-only variable). */
const cloudAt = (origin: string) => ({ CLOUD_ORIGIN: origin })
const SECRET = 'editions-api-test-secret-0123456789abcdef'
const ACCOUNT = { id: 'acc_1', name: 'Saltbo' }

interface Harness {
  cloud: FakeCloud
  env: Cloudflare.Env
}

function withCloud(): Harness {
  const cloud = createFakeCloud({ origin: CLOUD })
  const originalFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (new URL(request.url).origin !== CLOUD) return originalFetch(input, init)
    return cloud.handle(request)
  })
  return { cloud, env: { ...env, ...cloudAt(CLOUD), connectorCredentialsSecret: SECRET } }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

function apiFetch(testEnv: Cloudflare.Env, path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers }), testEnv)
}

async function createUser(role: 'admin' | 'user'): Promise<{ cookie: string; userId: string }> {
  const userId = crypto.randomUUID()
  const sessionToken = crypto.randomUUID()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`,
    ).bind(userId, `User ${userId.slice(0, 4)}`, `${userId}@airkino.test`, role, Date.now(), Date.now()),
    sessionInsert(env.DB, userId, sessionToken),
  ])
  return { cookie: await sessionCookie(sessionToken), userId }
}

async function edition(testEnv: Cloudflare.Env, cookie: string) {
  const response = await apiFetch(testEnv, '/api/edition', { cookie })
  expect(response.status).toBe(200)
  return (await response.json()) as {
    edition: string
    usage: Array<{ limit: string; used: number; max: number | null }>
    hostedDownload: { usedBytes: number; downloadedBytes: number; uploadedBytes: number; allowanceBytes: number | null }
  }
}

function addNode(testEnv: Cloudflare.Env, cookie: string) {
  return apiFetch(testEnv, '/api/downloaders', {
    method: 'POST',
    cookie,
    body: JSON.stringify({ kind: 'airkino_agent', description: 'NAS', enabled: true }),
  })
}

async function waitFor<T>(read: () => Promise<T | null>, timeoutMs = 5_000): Promise<T> {
  const started = Date.now()
  for (;;) {
    const value = await read()
    if (value !== null) return value
    if (Date.now() - started > timeoutMs) throw new Error('Timed out')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

async function sync(testEnv: Cloudflare.Env, cookie: string) {
  const response = await apiFetch(testEnv, '/api/license/syncs', { method: 'POST', cookie })
  expect(response.status).toBe(200)
  return (await response.json()) as {
    instanceId: string
    account?: { id: string; name: string }
    manageUrl: string | null
  }
}

/** Connects the instance to an account as an administrator does: starts a claim here, approves it in the cloud, syncs. */
async function connect(h: Harness, cookie: string) {
  const started = await apiFetch(h.env, '/api/license/claims', { method: 'POST', cookie })
  expect(started.status).toBe(201)
  const claim = (await started.json()) as { userCode: string }
  h.cloud.approveClaim(claim.userCode, ACCOUNT)
  return sync(h.env, cookie)
}

describe('editions (ADR 0010, ADR 0011)', () => {
  it('refuses a second own node on Community, then Pro bought in the cloud unlocks at the next sync [spec: editions/pro-from-sync]', async () => {
    const h = withCloud()
    const { cookie } = await createUser('admin')

    expect((await addNode(h.env, cookie)).status).toBe(201)
    const refused = await addNode(h.env, cookie)
    expect(refused.status).toBe(403)
    expect(refused.headers.get('content-type')).toContain('application/problem+json')
    expect(await refused.json()).toMatchObject({
      type: `${ORIGIN}/problems/pro-required`,
      limit: 'downloadNodes',
      max: 1,
    })
    const { instanceId } = await sync(h.env, cookie)
    expect((await edition(h.env, cookie)).edition).toBe('community')

    // Pro is bought for the instance in the cloud; the next sync brings it, with no redeploy.
    h.cloud.grant(instanceId, ['pro'])
    await sync(h.env, cookie)
    const pro = await edition(h.env, cookie)
    expect(pro.edition).toBe('pro')
    expect(pro.usage.every((item) => item.max === null)).toBe(true)
    expect((await addNode(h.env, cookie)).status).toBe(201)
    // A license alone grants no cloud service: hosted download needs an account.
    expect(h.cloud.attachmentRequests).toHaveLength(0)
  })

  it('connects the instance to an account with a claim the administrator approves in the cloud [spec: hosted/claim]', async () => {
    const h = withCloud()
    const { cookie } = await createUser('admin')
    const started = await apiFetch(h.env, '/api/license/claims', { method: 'POST', cookie })
    expect(started.status).toBe(201)
    expect(started.headers.get('cache-control')).toContain('no-store')
    const claim = (await started.json()) as Record<string, string>
    expect(claim).toEqual({
      userCode: expect.stringMatching(/^[A-Z]{4}-[A-Z]{4}$/u),
      verificationUri: `${CLOUD}/claim`,
      verificationUriComplete: `${CLOUD}/claim?code=${encodeURIComponent(claim.userCode as string)}`,
      expiresAt: expect.any(String),
    })
    expect(Date.parse(claim.expiresAt as string) - Date.now()).toBeGreaterThan(14 * 60_000)
    // The instance registered to start it, and belongs to no account until the code is approved.
    expect(h.cloud.instances.size).toBe(1)
    const before = (await (await apiFetch(h.env, '/api/license', { cookie })).json()) as Record<string, unknown>
    expect(before.account).toBeUndefined()
    // The cloud names its pages for the instance in a sync, so none show before one.
    expect(before.manageUrl).toBeNull()

    h.cloud.approveClaim(claim.userCode as string, ACCOUNT)
    const synced = await sync(h.env, cookie)
    expect(synced.account).toEqual(ACCOUNT)
    expect(synced.manageUrl).toBe(`${CLOUD}/instances`)
    expect(await (await apiFetch(h.env, '/api/edition', { cookie })).json()).toMatchObject({ account: ACCOUNT })

    const again = await apiFetch(h.env, '/api/license/claims', { method: 'POST', cookie })
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({ type: `${ORIGIN}/problems/instance-claimed` })
  })

  it('meters hosted traffic per instance and no longer reports it with the sync [spec: editions/hosted-metering]', async () => {
    const h = withCloud()
    const { cookie, userId } = await createUser('admin')
    await connect(h, cookie)
    const listed = (await (await apiFetch(h.env, '/api/downloaders', { cookie })).json()) as {
      items: Array<{ id: string; kind: string }>
    }
    const hosted = listed.items.find((item) => item.kind === 'airkino_cloud') as { id: string }

    // The official node joins with the code the instance handed the cloud, and connects.
    const node = await nodeKey()
    const joined = await apiFetch(h.env, '/api/downloaders/joins', {
      method: 'POST',
      headers: { DPoP: await nodeProof(node, 'POST', `${ORIGIN}/api/downloaders/joins`) },
      body: JSON.stringify({ joinCode: h.cloud.attachmentRequests.at(-1)?.joinCode, nodePublicKey: node.publicJwk }),
    })
    expect(joined.status).toBe(201)
    const sessionPath = `/api/downloaders/${hosted.id}/session`
    const session = await apiFetch(h.env, sessionPath, {
      headers: { Upgrade: 'websocket', DPoP: await nodeProof(node, 'GET', `${ORIGIN}${sessionPath}`) },
    })
    expect(session.status).toBe(101)
    const ws = session.webSocket as WebSocket
    ws.accept()

    const downloadId = crypto.randomUUID()
    const now = new Date().toISOString()
    await env.DB.prepare(
      `INSERT INTO downloads (id, user_id, idempotency_key, request_hash, resource_ref, resource_kind, resource_key, downloader_id, spec_json, status, created_at, updated_at)
       VALUES (?, ?, ?, 'hash', 'ref', 'release', 'tmdb:movie:550', ?, '{"sourceType":"magnet","uri":"magnet:?xt=urn:btih:0000000000000000000000000000000000000000"}', 'running', ?, ?)`,
    )
      .bind(downloadId, userId, `key-${downloadId}`, hosted.id, now, now)
      .run()

    const progress = async (downloadedBytes: number, storageUploadedBytes: number) => {
      ws.send(JSON.stringify({ type: 'task.progress', downloadId, downloadedBytes, storageUploadedBytes }))
      await waitFor(async () => {
        const row = await env.DB.prepare('SELECT downloaded_bytes, storage_uploaded_bytes FROM downloads WHERE id = ?')
          .bind(downloadId)
          .first<{ downloaded_bytes: number; storage_uploaded_bytes: number }>()
        return row?.downloaded_bytes === downloadedBytes && row.storage_uploaded_bytes === storageUploadedBytes
          ? true
          : null
      })
    }
    await progress(4_000, 0)
    await progress(10_000, 3_000)

    const usage = await waitFor(async () => {
      const { hostedDownload } = await edition(h.env, cookie)
      return hostedDownload.usedBytes === 13_000 ? hostedDownload : null
    })
    expect(usage).toMatchObject({ downloadedBytes: 10_000, uploadedBytes: 3_000 })

    // The double refuses a sync that carries usage, so a passing sync proves none is sent.
    await sync(h.env, cookie)
    ws.close()
  })

  it('refuses a sixth member on Community before the account is created [spec: editions/community-limit]', async () => {
    const h = withCloud()
    const { cookie } = await createUser('admin')
    const before = (await edition(h.env, cookie)).usage.find((item) => item.limit === 'members')?.used ?? 0
    for (let i = before; i < 5; i++) await createUser('user')
    const response = await apiFetch(h.env, '/auth/admin/create-user', {
      method: 'POST',
      cookie,
      body: JSON.stringify({ name: 'Sixth', email: 'sixth@airkino.test', password: 'abcd-efgh-ijkl', role: 'user' }),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ limit: 'members', max: 5 })
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'sixth@airkino.test'").first('n')).toBe(
      0,
    )
  })

  it('refuses a second notification channel on Community before it is saved [spec: editions/community-limit]', async () => {
    const h = withCloud()
    const { cookie } = await createUser('admin')
    const channel = (label: string) =>
      apiFetch(h.env, '/api/notifications/channels', {
        method: 'POST',
        cookie,
        body: JSON.stringify({
          kind: 'telegram',
          label,
          config: { botToken: '1:abc', chatId: '-1001' },
          language: 'en',
        }),
      })
    const before = (await edition(h.env, cookie)).usage.find((item) => item.limit === 'notificationChannels')?.used ?? 0
    if (before === 0) expect((await channel('first')).status).toBe(201)
    const response = await channel('second')
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ limit: 'notificationChannels', max: 1 })
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS n FROM notification_channels WHERE label = 'second'").first('n'),
    ).toBe(0)
  })

  it('needs an administrator to read the edition or start a claim', async () => {
    const { cookie } = await createUser('user')
    const testEnv = { ...env, connectorCredentialsSecret: SECRET }
    expect((await apiFetch(testEnv, '/api/edition', { cookie })).status).toBe(403)
    expect((await apiFetch(testEnv, '/api/license/claims', { method: 'POST', cookie })).status).toBe(403)
  })
})
