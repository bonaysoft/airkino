import { env } from 'cloudflare:test'
import { app } from '@server/app'
import worker from '@server/worker'
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeCharter, type FakeCharter, FREE_HOSTED_LIMITS } from '../../scripts/fake-charter/charter'
import { sessionCookie, sessionInsert } from './sessions'

const ORIGIN = 'https://airkino.test'
const CHARTER = 'https://charter.test'
/** Stands the Charter double in for the built-in origin (CHARTER_ORIGIN is a test-only variable). */
const charterAt = (origin: string) => ({ CHARTER_ORIGIN: origin })
const SECRET = env.connectorCredentialsSecret
const ACCOUNT = { id: 'acc_1', name: 'Saltbo' }

interface CharterCall {
  method: string
  url: string
  headers: Headers
}

interface Harness {
  charter: FakeCharter
  /** Every request the instance sent to Charter. */
  calls: CharterCall[]
  env: Cloudflare.Env
}

function withCharter(): Harness {
  const charter = createFakeCharter({ origin: CHARTER })
  const calls: CharterCall[] = []
  const originalFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (new URL(request.url).origin !== CHARTER) return originalFetch(input, init)
    calls.push({ method: request.method, url: request.url, headers: request.headers })
    return charter.handle(request)
  })
  return { charter, calls, env: { ...env, ...charterAt(CHARTER), connectorCredentialsSecret: SECRET } }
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

async function createAdmin(): Promise<{ cookie: string; userId: string }> {
  const userId = crypto.randomUUID()
  const sessionToken = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, 'Admin', ?, 'admin', 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
    ).bind(userId, `${userId}@airkino.test`, `subject-${userId}`, now, Date.now(), Date.now()),
    sessionInsert(env.DB, userId, sessionToken),
  ])
  return { cookie: await sessionCookie(sessionToken), userId }
}

async function syncLicense(h: Harness, cookie: string) {
  const response = await apiFetch(h.env, '/api/license/syncs', { method: 'POST', cookie })
  expect(response.status).toBe(200)
  return (await response.json()) as {
    instanceId?: string
    account?: { id: string; name: string }
    services: Array<{ key: string; limits: Record<string, number> }>
    license?: { edition: string; entitlements: string[] }
    hostedRefusal?: string
  }
}

interface DownloaderView {
  id: string
  kind: string
  enabled: boolean
  node: { keyThumbprint: string } | null
  attachment?: { attachmentId: string; status: string }
}

async function listDownloaders(testEnv: Cloudflare.Env, cookie: string) {
  const response = await apiFetch(testEnv, '/api/downloaders', { cookie })
  return ((await response.json()) as { items: DownloaderView[] }).items
}

async function hostedDownloader(testEnv: Cloudflare.Env, cookie: string) {
  return (await listDownloaders(testEnv, cookie)).find((item) => item.kind === 'airkino_cloud') ?? null
}

async function nodeKey() {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' })
  const { x } = await exportJWK(publicKey)
  const publicJwk = { kty: 'OKP' as const, crv: 'Ed25519' as const, x: x as string }
  return { privateKey, publicJwk, thumbprint: await calculateJwkThumbprint(publicJwk) }
}

function proof(key: Awaited<ReturnType<typeof nodeKey>>, method: string, url: string) {
  return new SignJWT({ htm: method, htu: url, jti: crypto.randomUUID(), iat: Math.floor(Date.now() / 1000) })
    .setProtectedHeader({ typ: 'dpop+jwt', alg: 'EdDSA', jwk: key.publicJwk })
    .sign(key.privateKey)
}

function closed(ws: WebSocket): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for the WebSocket to close')), 5_000)
    ws.addEventListener(
      'close',
      (event) => {
        clearTimeout(timer)
        resolve(event.code)
      },
      { once: true },
    )
  })
}

/** Registers the instance, connects it to an account on Charter, and syncs again: the free allowance gives it hosted download. */
async function provision(h: Harness, cookie: string) {
  const anonymous = await syncLicense(h, cookie)
  expect(anonymous.instanceId).toMatch(/^ins_/u)
  expect(anonymous).toMatchObject({ services: [] })
  expect(anonymous.account).toBeUndefined()
  expect(await hostedDownloader(h.env, cookie)).toBeNull()
  h.charter.connect(anonymous.instanceId as string, ACCOUNT)
  return syncLicense(h, cookie)
}

describe('hosted download', () => {
  // First in the file: the instance has no hosted downloader yet.
  it('registers with the built-in Charter, links to its pages, and survives it being unreachable [spec: hosted/built-in-charter]', async () => {
    const { cookie } = await createAdmin()
    // No CHARTER_ORIGIN of its own: the test environment's stand-in for the built-in origin.
    const charter = (env as { CHARTER_ORIGIN?: string }).CHARTER_ORIGIN as string
    const calls: string[] = []
    const originalFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new Request(input, init).url
      if (new URL(url).origin !== charter) return originalFetch(input, init)
      calls.push(url)
      throw new TypeError('fetch failed')
    })
    const testEnv = { ...env, connectorCredentialsSecret: SECRET }

    const pending: Promise<unknown>[] = []
    await worker.scheduled({ cron: '0 */6 * * *' } as ScheduledController, testEnv, {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext)
    await Promise.all(pending)

    expect(calls).toEqual([`${charter}/v1/instances`])
    expect(await hostedDownloader(testEnv, cookie)).toBeNull()
    const license = await apiFetch(testEnv, '/api/license', { cookie })
    expect(await license.json()).toEqual({ manageUrl: `${charter}/instances`, services: [] })
    const edition = await apiFetch(testEnv, '/api/edition', { cookie })
    expect(await edition.json()).toMatchObject({
      manageUrl: `${charter}/instances`,
      proPurchaseUrl: `${charter}/billing`,
      hostedPurchaseUrl: `${charter}/billing`,
    })
  })

  it('provisions the hosted downloader on the free allowance and asks Charter to attach a node with a join code [spec: hosted/provision-from-services]', async () => {
    const h = withCharter()
    const { cookie } = await createAdmin()

    const synced = await provision(h, cookie)
    expect(synced).toMatchObject({
      account: ACCOUNT,
      services: [{ key: 'hosted_download', limits: FREE_HOSTED_LIMITS }],
    })
    expect(synced.license).toBeUndefined()

    // Registered anonymously, with its own key, and every call proved that key alone.
    const [registration] = [...h.charter.instances.values()]
    expect(registration).toMatchObject({ productLine: 'airkino', instanceUrl: ORIGIN, version: expect.any(String) })
    expect(h.calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      'POST /v1/instances',
      'POST /v1/license/sync',
      'POST /v1/license/sync',
      'POST /v1/hosted-download/attachments',
    ])
    for (const call of h.calls) {
      expect(call.headers.get('Authorization')).toBeNull()
      expect(call.headers.get('DPoP')).toBeTruthy()
    }

    // An enabled hosted downloader that administrators see but cannot change.
    const hosted = await hostedDownloader(h.env, cookie)
    expect(hosted).toMatchObject({ enabled: true, node: null, attachment: { status: 'pending' } })
    const id = hosted?.id as string
    const patch = await apiFetch(h.env, `/api/downloaders/${id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: false }),
    })
    expect(patch.status).toBe(403)
    expect(await patch.json()).toMatchObject({ type: expect.stringMatching(/\/problems\/managed-downloader$/u) })
    expect((await apiFetch(h.env, `/api/downloaders/${id}`, { method: 'DELETE', cookie })).status).toBe(403)
    expect((await apiFetch(h.env, `/api/downloaders/${id}/join-codes`, { method: 'POST', cookie })).status).toBe(403)
    const create = await apiFetch(h.env, '/api/downloaders', {
      method: 'POST',
      cookie,
      body: JSON.stringify({ kind: 'airkino_cloud', credentials: {}, options: {}, enabled: true }),
    })
    expect(create.status).toBe(422)
    expect(await hostedDownloader(h.env, cookie)).toMatchObject({ id, enabled: true })

    // The attachment names the downloader, the join URL and a one-hour join code that a node can use.
    expect(h.charter.attachmentRequests).toHaveLength(1)
    const [attachment] = h.charter.attachmentRequests
    expect(attachment).toMatchObject({
      instanceUrl: ORIGIN,
      joinUrl: `${ORIGIN}/api/downloaders/joins`,
      downloaderId: id,
      joinCode: expect.stringMatching(/^akj_[A-Za-z0-9_-]{43}$/u),
      keyThumbprint: registration?.keyThumbprint,
    })
    expect(hosted?.attachment?.attachmentId).toBe(attachment?.attachmentId)
    const expiresAt = await env.DB.prepare(
      'SELECT expires_at - created_at AS ttl FROM downloader_join_codes WHERE downloader_id = ? AND used_at IS NULL AND revoked_at IS NULL',
    )
      .bind(id)
      .first('ttl')
    expect(expiresAt).toBe(3_600_000)

    const node = await nodeKey()
    const joined = await apiFetch(h.env, '/api/downloaders/joins', {
      method: 'POST',
      headers: { DPoP: await proof(node, 'POST', `${ORIGIN}/api/downloaders/joins`) },
      body: JSON.stringify({ joinCode: attachment?.joinCode, nodePublicKey: node.publicJwk, nodeName: 'official-1' }),
    })
    expect(joined.status).toBe(201)

    // Once a node is bound, a sync only confirms the attachment.
    await syncLicense(h, cookie)
    expect(h.charter.attachmentRequests).toHaveLength(2)
    expect(h.charter.attachmentRequests[1]).not.toHaveProperty('joinCode')
    expect(await listDownloaders(h.env, cookie)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id, node: expect.objectContaining({ keyThumbprint: node.thumbprint }) }),
      ]),
    )
    expect((await listDownloaders(h.env, cookie)).filter((item) => item.kind === 'airkino_cloud')).toHaveLength(1)
  })

  it('disables the hosted downloader, refuses its node and fails its downloads when the instance leaves its account [spec: hosted/service-removed]', async () => {
    const h = withCharter()
    const { cookie, userId } = await createAdmin()
    await provision(h, cookie)
    const hosted = (await hostedDownloader(h.env, cookie)) as DownloaderView
    const sessionUrl = `${ORIGIN}/api/downloaders/${hosted.id}/session`

    // A node joined with the submitted code and is connected.
    const node = await nodeKey()
    const joinCode = h.charter.attachmentRequests.at(-1)?.joinCode
    const joined = await apiFetch(h.env, '/api/downloaders/joins', {
      method: 'POST',
      headers: { DPoP: await proof(node, 'POST', `${ORIGIN}/api/downloaders/joins`) },
      body: JSON.stringify({ joinCode, nodePublicKey: node.publicJwk }),
    })
    expect(joined.status).toBe(201)
    const session = await apiFetch(h.env, `/api/downloaders/${hosted.id}/session`, {
      headers: { Upgrade: 'websocket', DPoP: await proof(node, 'GET', sessionUrl) },
    })
    expect(session.status).toBe(101)
    const ws = session.webSocket as WebSocket
    ws.accept()
    const sessionClosed = closed(ws)

    // A download running on it, and one that already finished.
    const now = new Date().toISOString()
    const running = crypto.randomUUID()
    const finished = crypto.randomUUID()
    const insert = (id: string, status: string) =>
      env.DB.prepare(
        `INSERT INTO downloads (id, user_id, idempotency_key, request_hash, resource_ref, resource_kind, resource_key, downloader_id, spec_json, status, created_at, updated_at)
         VALUES (?, ?, ?, 'hash', 'ref', 'release', 'tmdb:movie:550', ?, '{"sourceType":"magnet","uri":"magnet:?xt=urn:btih:0000000000000000000000000000000000000000"}', ?, ?, ?)`,
      ).bind(id, userId, `key-${id}`, hosted.id, status, now, now)
    await env.DB.batch([insert(running, 'running'), insert(finished, 'completed')])

    // The instance is released on Charter; it syncs without calling the service.
    const registration = [...h.charter.instances.values()][0]
    h.charter.release(registration?.instanceId as string)
    const attachmentsBefore = h.charter.attachmentRequests.length
    const synced = await syncLicense(h, cookie)
    expect(synced.account).toBeUndefined()
    expect(synced.services).toEqual([])
    expect(h.charter.attachmentRequests).toHaveLength(attachmentsBefore)

    // The downloader is disabled and forgets its node; the node's session is closed and refused.
    expect(await sessionClosed).toBe(4401)
    expect(await hostedDownloader(h.env, cookie)).toMatchObject({ id: hosted.id, enabled: false, node: null })
    const refused = await apiFetch(h.env, `/api/downloaders/${hosted.id}/session`, {
      headers: { Upgrade: 'websocket', DPoP: await proof(node, 'GET', sessionUrl) },
    })
    expect(refused.status).toBe(401)
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM downloader_join_codes WHERE downloader_id = ? AND used_at IS NULL AND revoked_at IS NULL',
      )
        .bind(hosted.id)
        .first('n'),
    ).toBe(0)

    // The running download failed with entitlement_ended; the finished one is untouched.
    const failed = (await (await apiFetch(h.env, `/api/downloads/${running}`, { cookie })).json()) as {
      status: string
      error: string
    }
    expect(failed).toMatchObject({ status: 'failed', error: 'entitlement_ended' })
    const done = (await (await apiFetch(h.env, `/api/downloads/${finished}`, { cookie })).json()) as { status: string }
    expect(done.status).toBe('completed')

    // It can be retried on another downloader.
    const other = await apiFetch(h.env, '/api/downloaders', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'Own node',
        kind: 'airkino_agent',
        credentials: {},
        options: {},
        enabled: true,
      }),
    })
    const otherId = ((await other.json()) as { id: string }).id
    expect((await apiFetch(h.env, `/api/downloads/${running}/retries`, { method: 'POST', cookie })).status).toBe(409)
    const retried = await apiFetch(h.env, `/api/downloads/${running}/retries`, {
      method: 'POST',
      cookie,
      body: JSON.stringify({ downloaderId: otherId }),
    })
    expect(retried.status).toBe(201)
    expect(await retried.json()).toMatchObject({ downloaderId: otherId })
  })
  it('shows a refused attachment and keeps the sync, then clears it once the node attaches [spec: hosted/refused]', async () => {
    const h = withCharter()
    const { cookie } = await createAdmin()
    await provision(h, cookie)
    const attached = h.charter.attachmentRequests.length

    // The account's allowance is used up for the month: Charter refuses the attachment.
    h.charter.exhaust(ACCOUNT.id)
    const refused = await syncLicense(h, cookie)
    expect(refused).toMatchObject({ account: ACCOUNT, hostedRefusal: 'quota-exhausted' })
    expect(h.charter.attachmentRequests).toHaveLength(attached)
    expect(await hostedDownloader(h.env, cookie)).toMatchObject({ enabled: true })
    const edition = await apiFetch(h.env, '/api/edition', { cookie })
    expect(await edition.json()).toMatchObject({ hostedDownload: { available: true, refusal: 'quota-exhausted' } })

    h.charter.exhaust(ACCOUNT.id, false)
    const cleared = await syncLicense(h, cookie)
    expect(cleared.hostedRefusal).toBeUndefined()
    expect(h.charter.attachmentRequests).toHaveLength(attached + 1)
  })
})
