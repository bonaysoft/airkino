import { env } from 'cloudflare:test'
import { createCharter } from '@server/adapters/gateways/charter'
import { app } from '@server/app'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeCharter, type FakeCharter } from '../../scripts/fake-charter/charter'
import { nodeKey, nodeProof } from './node-session'
import { sessionCookie, sessionInsert } from './sessions'

const ORIGIN = 'https://airkino.test'
const CHARTER = 'https://charter.test'
const SECRET = 'editions-api-test-secret-0123456789abcdef'

interface Harness {
  charter: FakeCharter
  env: Cloudflare.Env
}

function withCharter(): Harness {
  const charter = createFakeCharter({ origin: CHARTER })
  const originalFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (new URL(request.url).origin !== CHARTER) return originalFetch(input, init)
    return charter.handle(request)
  })
  return { charter, env: { ...env, CHARTER_URL: CHARTER, CONNECTOR_CREDENTIALS_SECRET: SECRET } }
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

describe('editions (ADR 0010)', () => {
  it('refuses a second own node on Community, then unlocks Pro at once with a licence code [spec: editions/activate-code]', async () => {
    const h = withCharter()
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
    expect((await edition(h.env, cookie)).edition).toBe('community')

    const code = h.charter.issueLicenseCode({
      edition: 'pro',
      entitlements: ['pro', 'hosted_download'],
      limits: { 'hosted_download.bytes_per_month': 300 * 1024 ** 3 },
    })
    const activated = await apiFetch(h.env, '/api/license/activations', {
      method: 'POST',
      cookie,
      body: JSON.stringify({ licenseCode: code }),
    })
    expect(activated.status).toBe(200)
    expect(await activated.json()).toMatchObject({
      license: { edition: 'pro', entitlements: ['pro', 'hosted_download'] },
    })

    // Pro at once, with no redeploy: the limits are gone and the included hosted download is there.
    const pro = await edition(h.env, cookie)
    expect(pro.edition).toBe('pro')
    expect(pro.usage.every((item) => item.max === null)).toBe(true)
    expect((await addNode(h.env, cookie)).status).toBe(201)
    expect(h.charter.attachmentRequests).toHaveLength(1)
  })

  it('meters hosted traffic per instance and reports it with the next sync [spec: editions/hosted-metering]', async () => {
    const h = withCharter()
    const { cookie, userId } = await createUser('admin')
    const code = h.charter.issueLicenseCode({ edition: 'pro', entitlements: ['pro', 'hosted_download'] })
    await apiFetch(h.env, '/api/license/activations', {
      method: 'POST',
      cookie,
      body: JSON.stringify({ licenseCode: code }),
    })
    const listed = (await (await apiFetch(h.env, '/api/downloaders', { cookie })).json()) as {
      items: Array<{ id: string; kind: string }>
    }
    const hosted = listed.items.find((item) => item.kind === 'airkino_cloud') as { id: string }

    // The official node joins with the code the instance handed Charter, and connects.
    const node = await nodeKey()
    const joined = await apiFetch(h.env, '/api/downloaders/joins', {
      method: 'POST',
      headers: { DPoP: await nodeProof(node, 'POST', `${ORIGIN}/api/downloaders/joins`) },
      body: JSON.stringify({ joinCode: h.charter.attachmentRequests.at(-1)?.joinCode, nodePublicKey: node.publicJwk }),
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

    const synced = await apiFetch(h.env, '/api/license/syncs', { method: 'POST', cookie })
    expect(synced.status).toBe(200)
    expect(h.charter.usageReports.at(-1)?.usage).toEqual({
      hostedDownload: { period: now.slice(0, 7), downloadedBytes: 10_000, uploadedBytes: 3_000 },
    })
    ws.close()
  })

  it('refuses an unknown code, and a code bound to another instance [spec: editions/invalid-code]', async () => {
    const h = withCharter()
    const { cookie } = await createUser('admin')
    const unknown = await apiFetch(h.env, '/api/license/activations', {
      method: 'POST',
      cookie,
      body: JSON.stringify({ licenseCode: 'AK-PRO-NONE-0000' }),
    })
    expect(unknown.status).toBe(422)
    expect(await unknown.json()).toMatchObject({ type: `${ORIGIN}/problems/invalid-license-code` })

    // Another instance activated the code first.
    const code = h.charter.issueLicenseCode({ edition: 'pro', entitlements: ['pro'] })
    const other = createCharter(CHARTER)
    const otherKey = await other.generateKey()
    await other.register(otherKey, { instanceUrl: 'https://other.test', version: '1' })
    await other.activate(otherKey, { licenseCode: code, instanceUrl: 'https://other.test', version: '1' })
    const used = await apiFetch(h.env, '/api/license/activations', {
      method: 'POST',
      cookie,
      body: JSON.stringify({ licenseCode: code }),
    })
    expect(used.status).toBe(409)
    expect(await used.json()).toMatchObject({ type: `${ORIGIN}/problems/license-code-used` })
    expect((await edition(h.env, cookie)).edition).toBe('community')
  })

  it('refuses a sixth member on Community before the account is created [spec: editions/community-limit]', async () => {
    const h = withCharter()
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

  it('needs an administrator, and Charter to activate a code', async () => {
    const { cookie } = await createUser('user')
    const testEnv = { ...env, CHARTER_URL: '', CONNECTOR_CREDENTIALS_SECRET: SECRET }
    expect((await apiFetch(testEnv, '/api/edition', { cookie })).status).toBe(403)
    const admin = await createUser('admin')
    const response = await apiFetch(testEnv, '/api/license/activations', {
      method: 'POST',
      cookie: admin.cookie,
      body: JSON.stringify({ licenseCode: 'AK-PRO-ABCD-0000' }),
    })
    expect(response.status).toBe(503)
    expect((await edition(testEnv, admin.cookie)).edition).toBe('community')
  })
})
