import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { hashSecret } from '@server/usecases/identity'
import { describe, expect, it, vi } from 'vitest'
import { type NodeKey, nodeKey, nodeProof as proof, seedLegacyAgentToken } from './node-session'

const ORIGIN = 'https://airkino.test'

function apiFetch(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers }), env)
}

async function createAdmin(): Promise<string> {
  const userId = crypto.randomUUID()
  const sessionToken = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, oidc_email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, 'Admin', ?, 'admin', 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
    ).bind(userId, `${userId}@airkino.test`, `subject-${userId}`, now, Date.now(), Date.now()),
    env.DB.prepare(
      `INSERT INTO application_sessions (id, token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      await hashSecret(sessionToken),
      userId,
      new Date(Date.now() + 3_600_000).toISOString(),
      now,
      now,
    ),
  ])
  return `__Host-airkino_session=${sessionToken}`
}

async function createDownloader(cookie: string): Promise<string> {
  const created = await apiFetch('/api/downloaders', {
    method: 'POST',
    cookie,
    body: JSON.stringify({ description: 'Node', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true }),
  })
  expect(created.status).toBe(201)
  return ((await created.json()) as { id: string }).id
}

async function issueJoinCode(cookie: string, downloaderId: string) {
  const issued = await apiFetch(`/api/downloaders/${downloaderId}/join-codes`, { method: 'POST', cookie })
  expect(issued.status).toBe(201)
  return (await issued.json()) as { joinCode: string; instanceUrl: string; expiresAt: string }
}

async function join(key: NodeKey, joinCode: string, extra: { proofKey?: NodeKey } = {}) {
  return apiFetch('/api/downloaders/joins', {
    method: 'POST',
    headers: { DPoP: await proof(extra.proofKey ?? key, 'POST', `${ORIGIN}/api/downloaders/joins`) },
    body: JSON.stringify({
      joinCode,
      nodePublicKey: key.publicJwk,
      nodeName: 'nas',
      agentVersion: '0.3.0',
      platform: 'linux/amd64',
    }),
  })
}

function sessionUrl(downloaderId: string) {
  return `${ORIGIN}/api/downloaders/${downloaderId}/session`
}

async function openSession(downloaderId: string, dpop: string) {
  return apiFetch(`/api/downloaders/${downloaderId}/session`, { headers: { Upgrade: 'websocket', DPoP: dpop } })
}

async function getNode(cookie: string, downloaderId: string) {
  const response = await apiFetch(`/api/downloaders/${downloaderId}`, { cookie })
  return ((await response.json()) as { node: { keyThumbprint: string } | null }).node
}

function nextMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for a WebSocket message')), 5_000)
    ws.addEventListener(
      'message',
      (event) => {
        clearTimeout(timer)
        resolve(String(event.data))
      },
      { once: true },
    )
  })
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

async function waitFor<T>(predicate: () => Promise<T | null>): Promise<T> {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value !== null) return value
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('Timed out waiting for condition')
}

describe('download nodes', () => {
  it('joins a node with a join code, opens its session with a proof and reports it online [spec: nodes/join-with-code, downloads/airkino-agent-session-health]', async () => {
    const cookie = await createAdmin()
    const downloaderId = await createDownloader(cookie)
    const key = await nodeKey()

    const code = await issueJoinCode(cookie, downloaderId)
    expect(code.joinCode).toMatch(/^akj_[A-Za-z0-9_-]{43}$/u)
    expect(code.instanceUrl).toBe(ORIGIN)
    const ttl = Date.parse(code.expiresAt) - Date.now()
    expect(ttl).toBeGreaterThan(24 * 3_600_000 - 60_000)
    expect(ttl).toBeLessThanOrEqual(24 * 3_600_000)

    const joined = await join(key, code.joinCode)
    expect(joined.status).toBe(201)
    expect(await joined.json()).toEqual({
      downloaderId,
      sessionUrl: `wss://airkino.test/api/downloaders/${downloaderId}/session`,
      nodeKeyThumbprint: key.thumbprint,
    })
    const view = (await (await apiFetch(`/api/downloaders/${downloaderId}`, { cookie })).json()) as Record<
      string,
      unknown
    >
    expect(view).toMatchObject({
      node: { keyThumbprint: key.thumbprint, nodeName: 'nas', agentVersion: '0.3.0', joinedAt: expect.any(String) },
      usesLegacyToken: false,
    })

    const session = await openSession(downloaderId, await proof(key, 'GET', sessionUrl(downloaderId)))
    expect(session.status).toBe(101)
    const ws = session.webSocket as WebSocket
    ws.accept()
    const pong = nextMessage(ws)
    ws.send('ping')
    expect(await pong).toBe('pong')
    const welcome = nextMessage(ws)
    ws.send(JSON.stringify({ type: 'worker.hello', agentVersion: '0.3.0' }))
    expect(JSON.parse(await welcome)).toMatchObject({ type: 'hub.welcome', downloaderId })
    const health = await apiFetch(`/api/downloaders/${downloaderId}/health`, { cookie })
    expect(await health.json()).toMatchObject({ status: 'online', message: 'Agent connected (0.3.0).' })
    ws.close(1000, 'bye')
  })

  it('refuses a join code that was used, expired or replaced, and binds no key [spec: nodes/join-code-single-use]', async () => {
    const cookie = await createAdmin()

    // Used: the second node is refused and the first node's key stays.
    const usedDownloader = await createDownloader(cookie)
    const first = await nodeKey()
    const second = await nodeKey()
    const used = await issueJoinCode(cookie, usedDownloader)
    expect((await join(first, used.joinCode)).status).toBe(201)
    const reused = await join(second, used.joinCode)
    expect(reused.status).toBe(401)
    expect(await reused.json()).toMatchObject({ type: expect.stringMatching(/\/problems\/invalid-join-code$/u) })
    expect(await getNode(cookie, usedDownloader)).toMatchObject({ keyThumbprint: first.thumbprint })

    // Issued more than 24 hours ago.
    const expiredDownloader = await createDownloader(cookie)
    const expired = await issueJoinCode(cookie, expiredDownloader)
    await env.DB.prepare('UPDATE downloader_join_codes SET created_at = ?, expires_at = ? WHERE downloader_id = ?')
      .bind(Date.now() - 25 * 3_600_000, Date.now() - 3_600_000, expiredDownloader)
      .run()
    const late = await join(first, expired.joinCode)
    expect(late.status).toBe(401)
    expect(await late.json()).toMatchObject({ type: expect.stringMatching(/\/problems\/invalid-join-code$/u) })
    expect(await getNode(cookie, expiredDownloader)).toBeNull()

    // Replaced by a newer code: only the newer one works.
    const replacedDownloader = await createDownloader(cookie)
    const older = await issueJoinCode(cookie, replacedDownloader)
    const newer = await issueJoinCode(cookie, replacedDownloader)
    expect((await join(first, older.joinCode)).status).toBe(401)
    expect(await getNode(cookie, replacedDownloader)).toBeNull()
    expect((await join(first, newer.joinCode)).status).toBe(201)

    // Unknown code, a key other than the proof's, and a disabled downloader.
    expect((await join(first, 'akj_unknown')).status).toBe(401)
    const mismatchDownloader = await createDownloader(cookie)
    const mismatch = await join(first, (await issueJoinCode(cookie, mismatchDownloader)).joinCode, {
      proofKey: second,
    })
    expect(mismatch.status).toBe(401)
    expect(await mismatch.json()).toMatchObject({ type: expect.stringMatching(/\/problems\/invalid-node-proof$/u) })
    expect(await getNode(cookie, mismatchDownloader)).toBeNull()
    const disabledDownloader = await createDownloader(cookie)
    const disabledCode = await issueJoinCode(cookie, disabledDownloader)
    await apiFetch(`/api/downloaders/${disabledDownloader}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: false }),
    })
    const refused = await join(first, disabledCode.joinCode)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ type: expect.stringMatching(/\/problems\/downloader-disabled$/u) })
    expect(await getNode(cookie, disabledDownloader)).toBeNull()
  })

  it("opens the session only with a fresh proof from the joined key, and closes the old key's session on a new join [spec: nodes/session-requires-node-key]", async () => {
    const cookie = await createAdmin()
    const downloaderId = await createDownloader(cookie)
    const joinedKey = await nodeKey()
    const otherKey = await nodeKey()
    expect((await join(joinedKey, (await issueJoinCode(cookie, downloaderId)).joinCode)).status).toBe(201)

    // Another key.
    const other = await openSession(downloaderId, await proof(otherKey, 'GET', sessionUrl(downloaderId)))
    expect(other.status).toBe(401)
    expect(other.headers.get('WWW-Authenticate')).toContain('DPoP')
    expect(await other.json()).toMatchObject({ type: expect.stringMatching(/\/problems\/invalid-node-proof$/u) })

    // A proof for another URL, and a stale one.
    expect((await openSession(downloaderId, await proof(joinedKey, 'GET', `${ORIGIN}/api/downloaders`))).status).toBe(
      401,
    )
    const stale = await proof(joinedKey, 'GET', sessionUrl(downloaderId), Math.floor(Date.now() / 1000) - 120)
    expect((await openSession(downloaderId, stale)).status).toBe(401)

    // A fresh proof opens it; the same proof again is a replay.
    const fresh = await proof(joinedKey, 'GET', sessionUrl(downloaderId))
    const opened = await openSession(downloaderId, fresh)
    expect(opened.status).toBe(101)
    const ws = opened.webSocket as WebSocket
    ws.accept()
    expect((await openSession(downloaderId, fresh)).status).toBe(401)

    // Disabling the downloader closes the session and refuses new ones.
    const disabledClose = closed(ws)
    await apiFetch(`/api/downloaders/${downloaderId}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: false }),
    })
    expect(await disabledClose).toBe(4401)
    expect((await openSession(downloaderId, await proof(joinedKey, 'GET', sessionUrl(downloaderId)))).status).toBe(401)
    await apiFetch(`/api/downloaders/${downloaderId}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: true }),
    })

    // Joining again with a new key replaces the old key and closes its session.
    const reopened = await openSession(downloaderId, await proof(joinedKey, 'GET', sessionUrl(downloaderId)))
    expect(reopened.status).toBe(101)
    const oldSession = reopened.webSocket as WebSocket
    oldSession.accept()
    const oldClosed = closed(oldSession)
    const newKey = await nodeKey()
    expect((await join(newKey, (await issueJoinCode(cookie, downloaderId)).joinCode)).status).toBe(201)
    expect(await oldClosed).toBe(4401)
    expect(await getNode(cookie, downloaderId)).toMatchObject({ keyThumbprint: newKey.thumbprint })
    expect((await openSession(downloaderId, await proof(joinedKey, 'GET', sessionUrl(downloaderId)))).status).toBe(401)
    const replaced = await openSession(downloaderId, await proof(newKey, 'GET', sessionUrl(downloaderId)))
    expect(replaced.status).toBe(101)
    const newSession = replaced.webSocket as WebSocket
    newSession.accept()

    // Deleting the downloader closes its session.
    const deletedClose = closed(newSession)
    expect((await apiFetch(`/api/downloaders/${downloaderId}`, { method: 'DELETE', cookie })).status).toBe(204)
    expect(await deletedClose).toBe(4401)
    await waitFor(async () =>
      (await apiFetch(`/api/downloaders/${downloaderId}`, { cookie })).status === 404 ? true : null,
    )
  })

  it('keeps a legacy agent connecting until its update exchanges the token for its own key once [spec: nodes/legacy-agent-migration]', async () => {
    const cookie = await createAdmin()
    const downloaderId = await createDownloader(cookie)
    const agentToken = await seedLegacyAgentToken(env.DB, downloaderId)
    const view = async () =>
      (await (await apiFetch(`/api/downloaders/${downloaderId}`, { cookie })).json()) as {
        node: { keyThumbprint: string; nodeName: string | null } | null
        usesLegacyToken: boolean
        configuredCredentials: string[]
      }
    const bearerSession = () =>
      apiFetch(`/api/downloaders/${downloaderId}/session`, {
        headers: { Upgrade: 'websocket', Authorization: `Bearer ${agentToken}` },
      })

    // The old agent still connects, with a deprecation warning, and the downloader needs an agent update.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const legacy = await bearerSession()
    expect(legacy.status).toBe(101)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`Deprecated: downloader ${downloaderId}`))
    warn.mockRestore()
    const legacyWs = legacy.webSocket as WebSocket
    legacyWs.accept()
    const welcome = nextMessage(legacyWs)
    legacyWs.send(JSON.stringify({ type: 'worker.hello', agentVersion: '0.2.0' }))
    expect(JSON.parse(await welcome)).toMatchObject({ type: 'hub.welcome', downloaderId })
    expect(await view()).toMatchObject({ node: null, usesLegacyToken: true })
    legacyWs.close(1000, 'updating')

    // The updated agent exchanges its token for its key; a wrong token is refused first.
    const key = await nodeKey()
    const exchange = async (token: string, exchangingKey: NodeKey = key) =>
      apiFetch('/api/downloaders/joins', {
        method: 'POST',
        headers: { DPoP: await proof(exchangingKey, 'POST', `${ORIGIN}/api/downloaders/joins`) },
        body: JSON.stringify({
          downloaderId,
          agentToken: token,
          nodePublicKey: exchangingKey.publicJwk,
          nodeName: 'nas',
          agentVersion: '0.3.0',
        }),
      })
    const wrong = await exchange('airkino_agt_wrong')
    expect(wrong.status).toBe(401)
    expect(await wrong.json()).toMatchObject({ type: expect.stringMatching(/\/problems\/invalid-agent-token$/u) })
    const exchanged = await exchange(agentToken)
    expect(exchanged.status).toBe(201)
    expect(await exchanged.json()).toEqual({
      downloaderId,
      sessionUrl: `wss://airkino.test/api/downloaders/${downloaderId}/session`,
      nodeKeyThumbprint: key.thumbprint,
    })

    // It connects with its key; the token opens no session and cannot be exchanged again.
    const keyed = await openSession(downloaderId, await proof(key, 'GET', sessionUrl(downloaderId)))
    expect(keyed.status).toBe(101)
    ;(keyed.webSocket as WebSocket).accept()
    const refused = await bearerSession()
    expect(refused.status).toBe(401)
    expect(await refused.json()).toMatchObject({ type: expect.stringMatching(/\/problems\/invalid-token$/u) })
    const again = await exchange(agentToken, await nodeKey())
    expect(again.status).toBe(401)
    expect(await view()).toMatchObject({
      node: { keyThumbprint: key.thumbprint, nodeName: 'nas' },
      usesLegacyToken: false,
      configuredCredentials: [],
    })
    ;(keyed.webSocket as WebSocket).close(1000, 'bye')
  })

  it('offers no way to issue an agent token, only join codes [spec: nodes/no-agent-tokens]', async () => {
    const cookie = await createAdmin()
    const downloaderId = await createDownloader(cookie)

    const issued = await apiFetch(`/api/downloaders/${downloaderId}/tokens`, { method: 'POST', cookie })
    expect(issued.status).toBe(404)
    const document = (await (await apiFetch('/api/openapi.json')).json()) as { paths: Record<string, unknown> }
    expect(Object.keys(document.paths).filter((path) => path.startsWith('/downloaders/'))).not.toContain(
      '/downloaders/{downloaderId}/tokens',
    )
    expect(document.paths).toHaveProperty('/downloaders/{downloaderId}/join-codes')

    const code = await issueJoinCode(cookie, downloaderId)
    expect(code.joinCode).toMatch(/^akj_/u)
  })
})
