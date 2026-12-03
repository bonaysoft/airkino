import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { createDeps } from '@server/composition'
import { issueTorrentResourceRef } from '@server/security/download-resource-ref'
import { openLiveStream } from '@server/usecases/stremio'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeCloud, type FakeCloud, type FakeNodeFrame } from '../../scripts/fake-cloud/cloud'
import { type NodeKey, nodeKey, nodeProof } from './node-session'
import { sessionCookie, sessionInsert } from './sessions'

// Hosted downloads go through the cloud's queue and are claimed by hosted nodes (ADR 0014).
// Stood in for: the cloud, by its test double at the suite's CLOUD_ORIGIN, which the
// DownloaderHub reaches too; each hosted node, by a node key with an instance session and a
// channel to the double.

const ORIGIN = 'https://airkino.test'
const CLOUD = (env as { CLOUD_ORIGIN?: string }).CLOUD_ORIGIN as string
const ACCOUNT = { id: 'acc_tasks', name: 'Tasks household' }
const LIMIT = 1

afterEach(() => vi.unstubAllGlobals())

function apiFetch(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (typeof init?.body === 'string' && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers }), env, {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
    props: {},
  } as unknown as ExecutionContext)
}

async function signIn(role: 'admin' | 'user' = 'admin') {
  const userId = crypto.randomUUID()
  const token = crypto.randomUUID()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, 'Tasks', ?, ?, 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
    ).bind(
      userId,
      `${userId}@airkino.test`,
      role,
      `subject-${userId}`,
      new Date().toISOString(),
      Date.now(),
      Date.now(),
    ),
    sessionInsert(env.DB, userId, token),
  ])
  return { userId, cookie: await sessionCookie(token) }
}

/** Messages a WebSocket received, and a way to wait for one. */
function inbox(ws: WebSocket) {
  const messages: Array<Record<string, unknown>> = []
  ws.addEventListener('message', (event) => messages.push(JSON.parse(String(event.data))))
  return {
    messages,
    async next(match: (message: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> {
      await expect.poll(() => messages.find(match), { timeout: 5_000 }).toBeTruthy()
      return messages.find(match) as Record<string, unknown>
    },
  }
}

interface HostedNode {
  name: string
  key: NodeKey
  ws: WebSocket
  hub: ReturnType<typeof inbox>
  /** What the cloud sent the node over its channel. */
  frames: FakeNodeFrame[]
  channel: ReturnType<FakeCloud['connectNode']>
  claim(downloadId: string): Promise<Record<string, unknown>>
}

/**
 * An instance connected to an account whose hosted download allows LIMIT tasks at once, with the
 * cloud's double standing in, and the hosted downloader that sync provisions.
 */
async function hostedInstance() {
  const cloud = createFakeCloud({ origin: CLOUD })
  const originalFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    return new URL(request.url).origin === CLOUD ? cloud.handle(request) : originalFetch(input, init)
  })
  // Each test starts from an instance without hosted nodes.
  await env.DB.prepare('UPDATE downloader_nodes SET deleted_at = ? WHERE deleted_at IS NULL').bind(Date.now()).run()
  const admin = await signIn()
  const sync = async () => {
    const response = await apiFetch('/api/license/syncs', { method: 'POST', cookie: admin.cookie })
    expect(response.status).toBe(200)
    return (await response.json()) as { instanceId: string }
  }
  const { instanceId } = await sync()
  cloud.connect(instanceId, ACCOUNT)
  cloud.setHostedLimits(ACCOUNT.id, { 'hosted_download.concurrent_tasks': LIMIT })
  await sync()
  const listed = (await (await apiFetch('/api/downloaders', { cookie: admin.cookie })).json()) as {
    items: Array<{ id: string; kind: string; attachment?: { attachmentId: string } }>
  }
  const hosted = listed.items.find((item) => item.kind === 'airkino_cloud')
  expect(hosted?.attachment?.attachmentId).toBeTruthy()
  const storage = await apiFetch('/api/storages', {
    method: 'POST',
    cookie: admin.cookie,
    body: JSON.stringify({
      name: `Hosted S3 ${crypto.randomUUID()}`,
      kind: 's3',
      endpoint: 'https://s3.hosted.test',
      bucket: 'media',
      prefix: 'library',
      isDefault: true,
      credentials: { accessKeyId: 'AKIA_HOSTED', secretAccessKey: 'SECRET_HOSTED' },
    }),
  })
  expect(storage.status).toBe(201)
  return {
    cloud,
    admin,
    instanceId,
    sync,
    downloaderId: hosted?.id as string,
    attachmentId: hosted?.attachment?.attachmentId as string,
    storageId: ((await storage.json()) as { id: string }).id,
  }
}

type Instance = Awaited<ReturnType<typeof hostedInstance>>

/**
 * A hosted node joins the instance with the newest join code the cloud holds, as the cloud's
 * join.request has it do, opens its session and its channel to the cloud.
 */
async function joinHostedNode(instance: Instance, name: string, joinCode?: string): Promise<HostedNode> {
  const code = joinCode ?? instance.cloud.attachments.get(instance.attachmentId)?.joinCode
  expect(code).toMatch(/^akj_/u)
  const key = await nodeKey()
  const joined = await apiFetch('/api/downloaders/joins', {
    method: 'POST',
    headers: { DPoP: await nodeProof(key, 'POST', `${ORIGIN}/api/downloaders/joins`) },
    body: JSON.stringify({ joinCode: code, nodePublicKey: key.publicJwk, nodeName: name }),
  })
  expect(joined.status).toBe(201)
  const node = await openSession(instance.downloaderId, key)
  const frames: FakeNodeFrame[] = []
  const channel = instance.cloud.connectNode(name, (frame) => frames.push(frame))
  channel.receive({ type: 'join.result', attachmentId: instance.attachmentId, ok: true })
  return { name, key, frames, channel, ...node }
}

async function openSession(downloaderId: string, key: NodeKey) {
  const path = `/api/downloaders/${downloaderId}/session`
  const session = await apiFetch(path, {
    headers: { Upgrade: 'websocket', DPoP: await nodeProof(key, 'GET', `${ORIGIN}${path}`) },
  })
  expect(session.status).toBe(101)
  const ws = session.webSocket as WebSocket
  ws.accept()
  const hub = inbox(ws)
  ws.send(JSON.stringify({ type: 'worker.hello', agentVersion: 'test' }))
  await hub.next((message) => message.type === 'hub.welcome')
  return {
    ws,
    hub,
    async claim(downloadId: string) {
      ws.send(JSON.stringify({ type: 'task.claim', downloadId }))
      return hub.next(
        (message) =>
          message.downloadId === downloadId &&
          ['task.assign', 'task.resume', 'task.refused'].includes(String(message.type)),
      )
    },
  }
}

async function createDownload(instance: Instance, downloaderId = instance.downloaderId) {
  const hash = crypto.randomUUID().replaceAll('-', '').padEnd(40, '0').slice(0, 40)
  const { resourceRef } = await issueTorrentResourceRef(
    env.downloadResourceRefSecret,
    instance.admin.userId,
    'tmdb:movie:550',
    {
      id: `item-${hash}`,
      downloadTarget: null,
      title: `Release ${hash.slice(0, 6)}`,
      fileName: 'release.mkv',
      indexer: 'mock',
      size: 16,
      seeders: 10,
      leechers: 1,
      files: 1,
      protocol: 'torrent',
      publishDate: '2026-12-01T00:00:00.000Z',
      downloadUrl: null,
      magnetUrl: `magnet:?xt=urn:btih:${hash}`,
      infoUrl: null,
      infoHash: hash,
      categories: ['Movies/HD'],
      categoryIds: [2040],
      indexerFlags: [],
      imdbId: null,
      tmdbId: 550,
      tvdbId: null,
    },
  )
  const response = await apiFetch('/api/downloads', {
    method: 'POST',
    cookie: instance.admin.cookie,
    headers: { 'Idempotency-Key': `dl-${crypto.randomUUID()}` },
    body: JSON.stringify({ resourceRef, downloaderId, storageId: instance.storageId }),
  })
  expect(response.status).toBe(201)
  return (await response.json()) as { id: string; status: string; queueReason?: string }
}

async function readDownload(instance: Instance, id: string) {
  const response = await apiFetch(`/api/downloads/${id}`, { cookie: instance.admin.cookie })
  expect(response.status).toBe(200)
  return (await response.json()) as { id: string; status: string; queueReason?: string; downloaderId: string }
}

const started = (node: HostedNode, downloadId: string) =>
  node.frames.some((frame) => frame.type === 'task.start' && frame.downloadId === downloadId)

describe('hosted tasks in the cloud queue', () => {
  it('queues a hosted download past the account limit with its reason, and runs it once the cloud starts it and a node claims it [spec: hosted/queued-in-cloud]', async () => {
    const instance = await hostedInstance()
    const node = await joinHostedNode(instance, 'node-a')

    // The first download is started by the cloud at once; its node claims it.
    const first = await createDownload(instance)
    expect(first).toMatchObject({ status: 'submitted' })
    expect(first).not.toHaveProperty('queueReason')
    expect(started(node, first.id)).toBe(true)
    expect(await node.claim(first.id)).toMatchObject({ type: 'task.assign', downloadId: first.id })

    // The account is at its limit: another download is accepted and waits, with the reason.
    const second = await createDownload(instance)
    expect(second).toMatchObject({ status: 'queued', queueReason: 'account-limit' })
    expect(await readDownload(instance, second.id)).toMatchObject({ status: 'queued', queueReason: 'account-limit' })
    expect(started(node, second.id)).toBe(false)
    expect(node.hub.messages.some((message) => message.downloadId === second.id)).toBe(false)

    // The first one ends; the cloud starts the waiting one, the node claims it and it runs.
    node.channel.receive({
      type: 'usage.report',
      attachmentId: instance.attachmentId,
      downloadId: first.id,
      final: true,
    })
    expect(started(node, second.id)).toBe(true)
    expect(await node.claim(second.id)).toMatchObject({
      type: 'task.assign',
      downloadId: second.id,
      storageId: instance.storageId,
    })
    node.ws.send(JSON.stringify({ type: 'task.progress', downloadId: second.id, downloadedBytes: 4, totalBytes: 16 }))
    await expect.poll(async () => (await readDownload(instance, second.id)).status).toBe('running')
    expect(await readDownload(instance, second.id)).not.toHaveProperty('queueReason')
    node.ws.close(1000, 'done')
  })

  it('refuses a claim from a node not joined to the hosted downloader, and for a withdrawn or moved download [spec: hosted/claim-checks]', async () => {
    const instance = await hostedInstance()
    // No hosted node is connected to the cloud: the download waits in its queue.
    const waiting = await createDownload(instance)
    expect(waiting).toMatchObject({ status: 'queued', queueReason: 'pool-full' })

    // A self-hosted node claims it through its own downloader.
    const own = await apiFetch('/api/downloaders', {
      method: 'POST',
      cookie: instance.admin.cookie,
      body: JSON.stringify({
        description: 'Own node',
        kind: 'airkino_agent',
        credentials: {},
        options: {},
        enabled: true,
      }),
    })
    const ownId = ((await own.json()) as { id: string }).id
    const code = await apiFetch(`/api/downloaders/${ownId}/join-codes`, {
      method: 'POST',
      cookie: instance.admin.cookie,
    })
    const { joinCode } = (await code.json()) as { joinCode: string }
    const ownKey = await nodeKey()
    const ownJoin = await apiFetch('/api/downloaders/joins', {
      method: 'POST',
      headers: { DPoP: await nodeProof(ownKey, 'POST', `${ORIGIN}/api/downloaders/joins`) },
      body: JSON.stringify({ joinCode, nodePublicKey: ownKey.publicJwk }),
    })
    expect(ownJoin.status).toBe(201)
    const ownSession = await openSession(ownId, ownKey)
    expect(await ownSession.claim(waiting.id)).toEqual({
      type: 'task.refused',
      downloadId: waiting.id,
      reason: 'not-hosted-node',
    })

    // The user cancels it while it waits, which withdraws it from the queue; a hosted node then claims it.
    const canceled = await apiFetch(`/api/downloads/${waiting.id}/cancellation`, {
      method: 'PUT',
      cookie: instance.admin.cookie,
    })
    expect(canceled.status).toBe(201)
    expect(instance.cloud.tasks.has(`${instance.attachmentId}:${waiting.id}`)).toBe(false)
    const node = await joinHostedNode(instance, 'node-b')
    expect(await node.claim(waiting.id)).toEqual({
      type: 'task.refused',
      downloadId: waiting.id,
      reason: 'not-waiting',
    })

    // And one that was moved to another downloader.
    const moved = await createDownload(instance, ownId)
    expect(await node.claim(moved.id)).toEqual({ type: 'task.refused', downloadId: moved.id, reason: 'not-waiting' })
    expect(node.hub.messages.some((message) => message.type === 'task.assign')).toBe(false)
    expect(await readDownload(instance, waiting.id)).toMatchObject({ status: 'canceled' })
    node.ws.close(1000, 'done')
    ownSession.ws.close(1000, 'done')
  })

  it('issues another join code while the cloud wants more nodes, and keeps each download and its stream reads on the node that claimed it [spec: hosted/several-nodes]', async () => {
    const instance = await hostedInstance()
    const first = await joinHostedNode(instance, 'node-a')
    const codes = () => instance.cloud.attachmentRequests.filter((request) => request.joinCode).length

    // One node is wanted and joined: a sync asks for no other.
    const before = codes()
    await instance.sync()
    expect(codes()).toBe(before)

    // The cloud wants two: the sync hands it another code, which it sends a node not yet joined.
    instance.cloud.setNodesWanted(instance.instanceId, 2)
    const frames: FakeNodeFrame[] = []
    const channel = instance.cloud.connectNode('node-b', (frame) => frames.push(frame))
    await instance.sync()
    expect(codes()).toBe(before + 1)
    const request = frames.find((frame) => frame.type === 'join.request')
    expect(request).toMatchObject({ attachmentId: instance.attachmentId, joinCode: expect.stringMatching(/^akj_/u) })
    const key = await nodeKey()
    const joined = await apiFetch('/api/downloaders/joins', {
      method: 'POST',
      headers: { DPoP: await nodeProof(key, 'POST', `${ORIGIN}/api/downloaders/joins`) },
      body: JSON.stringify({ joinCode: request?.joinCode, nodePublicKey: key.publicJwk, nodeName: 'node-b' }),
    })
    expect(joined.status).toBe(201)
    expect(await joined.json()).toMatchObject({ downloaderId: instance.downloaderId })
    channel.receive({ type: 'join.result', attachmentId: instance.attachmentId, ok: true })
    const second: HostedNode = {
      name: 'node-b',
      key,
      frames,
      channel,
      ...(await openSession(instance.downloaderId, key)),
    }
    // Both nodes hold sessions on the one hosted downloader.
    expect(instance.cloud.attachments.get(instance.attachmentId)?.nodes).toEqual(['node-a', 'node-b'])

    // The cloud starts the download on the first node; it is that node's, not the other's.
    instance.cloud.setHostedLimits(ACCOUNT.id, { 'hosted_download.concurrent_tasks': 2 })
    const download = await createDownload(instance)
    expect(started(first, download.id)).toBe(true)
    const assignment = await first.claim(download.id)
    expect(assignment).toMatchObject({ type: 'task.assign', downloadId: download.id })
    expect(await second.claim(download.id)).toEqual({
      type: 'task.refused',
      downloadId: download.id,
      reason: 'not-waiting',
    })

    // Its stream reads go to that node alone.
    first.ws.send(
      JSON.stringify({
        type: 'task.metadata',
        downloadId: download.id,
        infoHash: 'f'.repeat(40),
        totalBytes: 16,
        name: 'release',
        pieceLength: 16,
        pieceCount: 1,
        files: [{ index: 0, path: 'release/movie.mp4', offset: 0, length: 16 }],
      }),
    )
    await expect.poll(async () => (await readDownload(instance, download.id)).status).toBe('running')
    const read = apiFetch(`/api/downloads/${download.id}/files/0/stream`, {
      cookie: instance.admin.cookie,
      headers: { Range: 'bytes=0-' },
    })
    const want = await first.hub.next((message) => message.type === 'stream.want' && message.downloadId === download.id)
    expect(want).toMatchObject({ fileIdx: 0, offset: 0 })
    const uploaded = await apiFetch(`/api/downloads/${download.id}/stream-pieces/0`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${assignment.uploadToken}`,
        'Content-Type': 'application/octet-stream',
        'Content-Length': '16',
      },
      body: new Uint8Array(16).fill(7),
    })
    expect(uploaded.status).toBe(204)
    expect((await read).status).toBe(206)
    expect(second.hub.messages.some((message) => message.type === 'stream.want')).toBe(false)

    // Progress from the other node does not move it.
    second.ws.send(JSON.stringify({ type: 'task.failed', downloadId: download.id, error: 'not mine' }))
    first.ws.send(
      JSON.stringify({ type: 'task.progress', downloadId: download.id, downloadedBytes: 16, totalBytes: 16 }),
    )
    await expect.poll(async () => (await readDownload(instance, download.id)).status).toBe('running')
    first.ws.close(1000, 'done')
    second.ws.close(1000, 'done')
  })

  it('submits a download to the cloud again when the node running it goes away [spec: hosted/node-lost]', async () => {
    const instance = await hostedInstance()
    const node = await joinHostedNode(instance, 'node-a')
    const download = await createDownload(instance)
    expect(await node.claim(download.id)).toMatchObject({ type: 'task.assign' })
    node.ws.send(JSON.stringify({ type: 'task.progress', downloadId: download.id, downloadedBytes: 4, totalBytes: 16 }))
    await expect.poll(async () => (await readDownload(instance, download.id)).status).toBe('running')

    // The node goes away: its channel to the cloud ends what it ran, and its instance session closes.
    node.channel.close()
    expect(instance.cloud.tasks.has(`${instance.attachmentId}:${download.id}`)).toBe(false)
    node.ws.close(1001, 'gone')

    // The instance submits the download again; with no node left it waits in the queue.
    await expect
      .poll(() => instance.cloud.tasks.get(`${instance.attachmentId}:${download.id}`)?.status, { timeout: 5_000 })
      .toBe('queued')
    await expect
      .poll(async () => readDownload(instance, download.id), { timeout: 5_000 })
      .toMatchObject({ status: 'queued', queueReason: 'pool-full' })

    // Another node joins; the cloud starts it there, and that node claims it.
    instance.cloud.setNodesWanted(instance.instanceId, 2)
    await instance.sync()
    const replacement = await joinHostedNode(instance, 'node-c')
    expect(started(replacement, download.id)).toBe(true)
    expect(await replacement.claim(download.id)).toMatchObject({ type: 'task.assign', downloadId: download.id })
    replacement.ws.close(1000, 'done')
  })

  it('submits a live stream to the cloud queue rather than refusing it, and a player retry reuses it [spec: stremio/no-local-quota-guess]', async () => {
    const instance = await hostedInstance()
    const node = await joinHostedNode(instance, 'node-a')
    // The hosted downloader already runs as many downloads as the account may.
    const running = await createDownload(instance)
    expect(await node.claim(running.id)).toMatchObject({ type: 'task.assign' })

    const deps = createDeps(env)
    const infoHash = 'c'.repeat(40)
    const ticket = {
      kind: 'live' as const,
      userId: instance.admin.userId,
      magnet: `magnet:?xt=urn:btih:${infoHash}`,
      infoHash,
      mediaKey: 'tmdb:movie:45745',
      title: 'Sintel 2010',
      season: null,
      episode: null,
      exp: Math.floor(Date.now() / 1000) + 3600,
    }
    const play = () =>
      openLiveStream(
        deps,
        env,
        env.connectorCredentialsSecret,
        { ticket, limit: 2 },
        { filesWaitMs: 50, filesPollMs: 10 },
      )

    // Not refused: the stream's download is accepted and waits in the cloud's queue.
    await expect(play()).rejects.toMatchObject({ reason: 'piece-timeout' })
    const attempts = await deps.downloadsRepo.listByIdempotencyPrefix(instance.admin.userId, `stremio:${infoHash}:`)
    expect(attempts).toHaveLength(1)
    expect(attempts[0]).toMatchObject({ status: 'queued', queueReason: 'account-limit' })
    expect(instance.cloud.tasks.get(`${instance.attachmentId}:${attempts[0]?.id}`)).toMatchObject({ status: 'queued' })

    // The player retries: the waiting download is reused, and no other attempt starts.
    await expect(play()).rejects.toMatchObject({ reason: 'piece-timeout' })
    expect(
      await deps.downloadsRepo.listByIdempotencyPrefix(instance.admin.userId, `stremio:${infoHash}:`),
    ).toHaveLength(1)
    node.ws.close(1000, 'done')
  })
})
