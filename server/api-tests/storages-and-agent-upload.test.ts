import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { issueTorrentResourceRef } from '@server/security/download-resource-ref'
import { hashSecret } from '@server/usecases/identity'
import { afterEach, describe, expect, it, vi } from 'vitest'

const CREDENTIALS_SECRET = '0123456789abcdef0123456789abcdef'
const RESOURCE_REF_SECRET = 'fedcba9876543210fedcba9876543210'
const MOCK_S3_ORIGIN = 'https://s3.mock.test'

function testEnv() {
  return {
    ...env,
    CONNECTOR_CREDENTIALS_SECRET: CREDENTIALS_SECRET,
    DOWNLOAD_RESOURCE_REF_SECRET: RESOURCE_REF_SECRET,
  }
}

function apiFetch(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`https://zme.test${path}`, { ...init, headers }), testEnv())
}

async function createAuthedUser(label: string) {
  const userId = crypto.randomUUID()
  const sessionToken = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, oidc_email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, ?, ?, 'user', 0, ?, ?, ?, ?, ?)`,
    ).bind(
      userId,
      `User ${label}`,
      `${label}@zme.test`,
      'https://issuer.zme.test',
      `subject-${userId}`,
      now,
      Date.now(),
      Date.now(),
    ),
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
  return { userId, cookie: `__Host-zme_session=${sessionToken}` }
}

function installMockS3() {
  const multipartUploads = new Map<
    string,
    { objectKey: string; parts: Map<number, { body: Uint8Array; etag: string }> }
  >()
  const storedObjects = new Map<string, Uint8Array>()
  const probeCalls: Array<{ method: string; url: string; auth: string | null }> = []

  const originalFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init)
    const url = new URL(request.url)
    if (url.origin !== MOCK_S3_ORIGIN) {
      return originalFetch(input, init)
    }

    // HEAD /{bucket} -> probe
    if (request.method === 'HEAD') {
      probeCalls.push({ method: request.method, url: url.toString(), auth: request.headers.get('Authorization') })
      if (!request.headers.get('Authorization')?.startsWith('AWS4-HMAC-SHA256 ')) {
        return new Response(null, { status: 403 })
      }
      return new Response(null, { status: 200 })
    }

    // POST /{bucket}/{key}?uploads -> CreateMultipartUpload
    if (request.method === 'POST' && url.searchParams.has('uploads')) {
      const uploadId = `s3-up-${crypto.randomUUID()}`
      const objectKey = url.pathname.replace(/^\/[^/]+\//u, '')
      multipartUploads.set(uploadId, { objectKey, parts: new Map() })
      return new Response(
        `<InitiateMultipartUploadResult><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`,
        { status: 200, headers: { 'Content-Type': 'application/xml' } },
      )
    }

    // PUT /{bucket}/{key}?partNumber=N&uploadId=ID&X-Amz-Signature=... -> UploadPart
    if (request.method === 'PUT' && url.searchParams.has('partNumber') && url.searchParams.has('uploadId')) {
      const uploadId = url.searchParams.get('uploadId') ?? ''
      const partNumber = Number(url.searchParams.get('partNumber'))
      const signature = url.searchParams.get('X-Amz-Signature')
      if (!signature || !/^[0-9a-f]{64}$/u.test(signature)) {
        return new Response('Missing SigV4 signature', { status: 403 })
      }
      const upload = multipartUploads.get(uploadId)
      if (!upload) return new Response('NoSuchUpload', { status: 404 })
      const body = new Uint8Array(await request.arrayBuffer())
      const etag = `"part-${partNumber}-${body.byteLength}"`
      upload.parts.set(partNumber, { body, etag })
      return new Response(null, { status: 200, headers: { ETag: etag } })
    }

    // POST /{bucket}/{key}?uploadId=ID -> CompleteMultipartUpload
    if (request.method === 'POST' && url.searchParams.has('uploadId')) {
      const uploadId = url.searchParams.get('uploadId') ?? ''
      const upload = multipartUploads.get(uploadId)
      if (!upload) return new Response('NoSuchUpload', { status: 404 })
      const xml = await request.text()
      const partMatches = [...xml.matchAll(/<Part><PartNumber>(\d+)<\/PartNumber><ETag>([^<]+)<\/ETag><\/Part>/gu)]
      const chunks: Uint8Array[] = []
      let total = 0
      for (const match of partMatches) {
        const partNumber = Number(match[1])
        const stored = upload.parts.get(partNumber)
        if (!stored) return new Response('InvalidPart', { status: 400 })
        chunks.push(stored.body)
        total += stored.body.byteLength
      }
      const merged = new Uint8Array(total)
      let offset = 0
      for (const chunk of chunks) {
        merged.set(chunk, offset)
        offset += chunk.byteLength
      }
      storedObjects.set(upload.objectKey, merged)
      multipartUploads.delete(uploadId)
      return new Response(
        `<CompleteMultipartUploadResult><ETag>&quot;complete-${total}&quot;</ETag></CompleteMultipartUploadResult>`,
        { status: 200, headers: { 'Content-Type': 'application/xml' } },
      )
    }

    // DELETE /{bucket}/{key}?uploadId=ID -> AbortMultipartUpload
    if (request.method === 'DELETE' && url.searchParams.has('uploadId')) {
      multipartUploads.delete(url.searchParams.get('uploadId') ?? '')
      return new Response(null, { status: 204 })
    }

    return new Response('Unhandled mock S3 route', { status: 404 })
  })

  return { storedObjects, probeCalls }
}

function nextWsMessage(ws: WebSocket, timeoutMs = 5_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WebSocket message')), timeoutMs)
    ws.addEventListener(
      'message',
      (event) => {
        clearTimeout(timer)
        resolve(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data as ArrayBuffer))
      },
      { once: true },
    )
  })
}

async function waitFor<T>(predicate: () => Promise<T | null>, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value !== null) return value
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('Timed out waiting for condition')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('storages and zme_agent upload end-to-end slice', () => {
  it('creates, reads, merge-patches with If-Match, probes health, and soft-deletes S3 storages [spec: storages/crud-and-health]', async () => {
    const { cookie } = await createAuthedUser('storage-owner')
    const mockS3 = installMockS3()

    const createdResponse = await apiFetch('/api/storages', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        name: 'Primary S3',
        kind: 's3',
        endpoint: MOCK_S3_ORIGIN,
        bucket: 'media-bucket',
        region: 'us-east-1',
        prefix: 'zme',
        isDefault: true,
        credentials: {
          accessKeyId: 'AKIA_SUPER_SECRET_ID',
          secretAccessKey: 'SUPER_SECRET_ACCESS_KEY_VALUE',
        },
      }),
    })
    expect(createdResponse.status).toBe(201)
    expect(createdResponse.headers.get('Location')).toMatch(/^https:\/\/zme\.test\/api\/storages\/[0-9a-f-]+$/u)
    const initialEtag = createdResponse.headers.get('ETag')
    expect(initialEtag).toBeTruthy()
    expect(createdResponse.headers.get('Cache-Control')).toContain('no-transform')

    const createdText = await createdResponse.text()
    expect(createdText).not.toContain('AKIA_SUPER_SECRET_ID')
    expect(createdText).not.toContain('SUPER_SECRET_ACCESS_KEY_VALUE')
    const created = JSON.parse(createdText) as {
      id: string
      name: string
      credentialsConfigured: boolean
      createdAt: number
    }
    expect(created.credentialsConfigured).toBe(true)
    expect(typeof created.createdAt).toBe('number')

    // Credentials are stored encrypted in D1, never plaintext.
    const rawRow = await env.DB.prepare('SELECT credentials_encrypted, deleted_at FROM storages WHERE id = ?')
      .bind(created.id)
      .first<{ credentials_encrypted: string; deleted_at: number | null }>()
    expect(rawRow?.credentials_encrypted).toMatch(/^v1\./u)
    expect(rawRow?.credentials_encrypted).not.toContain('SUPER_SECRET_ACCESS_KEY_VALUE')
    expect(rawRow?.deleted_at).toBeNull()

    // Read & list
    const fetched = await apiFetch(`/api/storages/${created.id}`, { cookie })
    expect(fetched.status).toBe(200)
    expect(fetched.headers.get('ETag')).toBe(initialEtag)
    expect(fetched.headers.get('Cache-Control')).toContain('no-transform')

    const listed = await apiFetch('/api/storages', { cookie })
    expect(listed.status).toBe(200)
    expect((await listed.json()) as { items: unknown[]; pagination: { totalItems: number } }).toMatchObject({
      pagination: { totalItems: 1 },
    })

    // PATCH validation: 415 wrong content type, 428 missing If-Match, 412 stale If-Match
    const wrongType = await apiFetch(`/api/storages/${created.id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/json', 'If-Match': initialEtag ?? '' },
      body: JSON.stringify({ name: 'Wrong Type' }),
    })
    expect(wrongType.status).toBe(415)
    expect(wrongType.headers.get('Content-Type')).toContain('application/problem+json')

    const missingIfMatch = await apiFetch(`/api/storages/${created.id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ name: 'Missing Precondition' }),
    })
    expect(missingIfMatch.status).toBe(428)
    expect(missingIfMatch.headers.get('Content-Type')).toContain('application/problem+json')

    const staleIfMatch = await apiFetch(`/api/storages/${created.id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json', 'If-Match': `"storage-${created.id}-1"` },
      body: JSON.stringify({ name: 'Stale' }),
    })
    expect(staleIfMatch.status).toBe(412)
    expect(staleIfMatch.headers.get('Content-Type')).toContain('application/problem+json')

    // Valid merge-patch update
    const updatedResponse = await apiFetch(`/api/storages/${created.id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json', 'If-Match': initialEtag ?? '' },
      body: JSON.stringify({ name: 'Updated S3' }),
    })
    expect(updatedResponse.status).toBe(200)
    const updatedEtag = updatedResponse.headers.get('ETag')
    expect(updatedEtag).toBeTruthy()
    expect(updatedEtag).not.toBe(initialEtag)
    expect(await updatedResponse.json()).toMatchObject({ name: 'Updated S3' })

    // Health probe
    const healthResponse = await apiFetch(`/api/storages/${created.id}/health`, { cookie })
    expect(healthResponse.status).toBe(200)
    expect(await healthResponse.json()).toMatchObject({ status: 'online' })
    expect(mockS3.probeCalls).toHaveLength(1)

    // Soft delete
    const deletedResponse = await apiFetch(`/api/storages/${created.id}`, { method: 'DELETE', cookie })
    expect(deletedResponse.status).toBe(204)

    const afterDelete = await apiFetch(`/api/storages/${created.id}`, { cookie })
    expect(afterDelete.status).toBe(404)
    expect(afterDelete.headers.get('Content-Type')).toContain('application/problem+json')

    const tombstone = await env.DB.prepare('SELECT deleted_at FROM storages WHERE id = ?')
      .bind(created.id)
      .first<{ deleted_at: number | null }>()
    expect(typeof tombstone?.deleted_at).toBe('number')
  })

  it('connects a zme_agent over DownloaderHub WebSocket Hibernation and reflects live health [spec: downloads/zme-agent-session-health]', async () => {
    const { cookie } = await createAuthedUser('agent-health')

    const createdDownloaderRes = await apiFetch('/api/downloaders', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'Home Agent',
        kind: 'zme_agent',
        credentials: {},
        options: {},
        enabled: true,
      }),
    })
    expect(createdDownloaderRes.status).toBe(201)
    const downloader = (await createdDownloaderRes.json()) as { id: string }

    // Offline before agent connects
    const offlineHealth = await apiFetch(`/api/downloaders/${downloader.id}/health`, { cookie })
    expect(offlineHealth.status).toBe(200)
    expect(await offlineHealth.json()).toMatchObject({ status: 'offline' })

    // Issue one-time agent token
    const tokenRes = await apiFetch(`/api/downloaders/${downloader.id}/tokens`, { method: 'POST', cookie })
    expect(tokenRes.status).toBe(201)
    const tokenData = (await tokenRes.json()) as { token: string; sessionUrl: string }
    expect(tokenData.token).toMatch(/^zme_agt_/u)
    expect(tokenData.sessionUrl).toBe(`wss://zme.test/api/downloaders/${downloader.id}/session`)

    // Invalid token is rejected with 401 + WWW-Authenticate
    const unauthorizedWs = await apiFetch(`/api/downloaders/${downloader.id}/session`, {
      headers: { Upgrade: 'websocket', Authorization: 'Bearer wrong-token' },
    })
    expect(unauthorizedWs.status).toBe(401)
    expect(unauthorizedWs.headers.get('WWW-Authenticate')).toContain('Bearer')

    // Valid token upgrades WebSocket to DownloaderHub DO
    const wsRes = await apiFetch(`/api/downloaders/${downloader.id}/session`, {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${tokenData.token}` },
    })
    expect(wsRes.status).toBe(101)
    const ws = wsRes.webSocket
    expect(ws).toBeTruthy()
    ws!.accept()

    // WebSocket auto-response ping -> pong
    const pongPromise = nextWsMessage(ws!)
    ws!.send('ping')
    expect(await pongPromise).toBe('pong')

    // worker.hello -> hub.welcome
    const welcomePromise = nextWsMessage(ws!)
    ws!.send(JSON.stringify({ type: 'worker.hello', agentVersion: '1.2.3' }))
    expect(JSON.parse(await welcomePromise)).toMatchObject({
      type: 'hub.welcome',
      downloaderId: downloader.id,
    })

    // Live health now reports online with agent version
    const onlineHealth = await apiFetch(`/api/downloaders/${downloader.id}/health`, { cookie })
    expect(onlineHealth.status).toBe(200)
    expect(await onlineHealth.json()).toMatchObject({
      status: 'online',
      message: 'Agent connected (1.2.3).',
    })

    // Closing the socket transitions health back to offline
    ws!.close(1000, 'bye')
    const backOffline = await waitFor(async () => {
      const res = await apiFetch(`/api/downloaders/${downloader.id}/health`, { cookie })
      const body = (await res.json()) as { status: string }
      return body.status === 'offline' ? body : null
    })
    expect(backOffline.status).toBe('offline')
  })

  it('dispatches task.assign over DO, uploads parts directly to S3, renews part-grants, and completes the download [spec: downloads/zme-agent-multipart-upload]', async () => {
    const { userId, cookie } = await createAuthedUser('agent-upload')
    const mockS3 = installMockS3()

    // 1. Create S3 storage
    const storageRes = await apiFetch('/api/storages', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        name: 'Media S3',
        kind: 's3',
        endpoint: MOCK_S3_ORIGIN,
        bucket: 'media-bucket',
        region: 'us-east-1',
        prefix: 'downloads',
        isDefault: true,
        credentials: { accessKeyId: 'AKIA_UPLOAD', secretAccessKey: 'SECRET_UPLOAD' },
      }),
    })
    expect(storageRes.status).toBe(201)
    const storage = (await storageRes.json()) as { id: string }

    // 2. Create zme_agent downloader, issue token, connect WS
    const downloaderRes = await apiFetch('/api/downloaders', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'Edge Agent',
        kind: 'zme_agent',
        credentials: {},
        options: {},
        enabled: true,
      }),
    })
    const downloader = (await downloaderRes.json()) as { id: string }
    const tokenData = (await (
      await apiFetch(`/api/downloaders/${downloader.id}/tokens`, { method: 'POST', cookie })
    ).json()) as { token: string }

    const wsRes = await apiFetch(`/api/downloaders/${downloader.id}/session`, {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${tokenData.token}` },
    })
    expect(wsRes.status).toBe(101)
    const ws = wsRes.webSocket!
    ws.accept()

    const welcomePromise = nextWsMessage(ws)
    ws.send(JSON.stringify({ type: 'worker.hello', agentVersion: '2.0.0' }))
    await welcomePromise

    // 3. Create download targeting zme_agent + S3 storage
    const { resourceRef } = await issueTorrentResourceRef(RESOURCE_REF_SECRET, userId, 'tmdb:movie:550', {
      id: 'indexer-item-1',
      downloadTarget: null,
      title: 'Fight Club 1080p',
      fileName: 'fight-club.mkv',
      indexer: 'mock',
      size: 12,
      seeders: 10,
      leechers: 1,
      files: 1,
      protocol: 'torrent',
      publishDate: '2026-11-30T00:00:00.000Z',
      downloadUrl: null,
      magnetUrl: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567',
      infoUrl: null,
      infoHash: '0123456789abcdef0123456789abcdef01234567',
      categories: ['Movies/HD'],
      categoryIds: [2040],
      indexerFlags: [],
      imdbId: null,
      tmdbId: 550,
      tvdbId: null,
    })

    const assignPromise = nextWsMessage(ws)
    const createDlRes = await apiFetch('/api/downloads', {
      method: 'POST',
      cookie,
      headers: { 'Idempotency-Key': `dl-${crypto.randomUUID()}` },
      body: JSON.stringify({
        resourceRef,
        downloaderId: downloader.id,
        storageId: storage.id,
      }),
    })
    expect(createDlRes.status).toBe(201)
    expect(createDlRes.headers.get('ETag')).toBeTruthy()
    expect(createDlRes.headers.get('Cache-Control')).toContain('no-transform')
    const download = (await createDlRes.json()) as { id: string; storageId: string; status: string }
    expect(download.storageId).toBe(storage.id)
    expect(download.status).toBe('submitted')

    // 4. Agent receives task.assign with task-scoped uploadToken
    const assignMessage = JSON.parse(await assignPromise) as {
      type: string
      downloadId: string
      storageId: string
      uploadToken: string
    }
    expect(assignMessage.type).toBe('task.assign')
    expect(assignMessage.downloadId).toBe(download.id)
    expect(assignMessage.storageId).toBe(storage.id)
    expect(assignMessage.uploadToken).toMatch(/^zme_upl_/u)

    // 5. Agent reports task.metadata (infoHash + totalBytes) and task.progress
    ws.send(
      JSON.stringify({
        type: 'task.metadata',
        downloadId: download.id,
        infoHash: '0123456789abcdef0123456789abcdef01234567',
        totalBytes: 12,
        name: 'fight-club.mkv',
      }),
    )
    ws.send(
      JSON.stringify({
        type: 'task.progress',
        downloadId: download.id,
        stage: 'downloading',
        downloadedBytes: 12,
        totalBytes: 12,
        downloadBps: 4096,
      }),
    )

    const runningDownload = await waitFor(async () => {
      const res = await apiFetch(`/api/downloads/${download.id}`, { cookie })
      const body = (await res.json()) as { status: string; infoHash: string | null }
      return body.infoHash === '0123456789abcdef0123456789abcdef01234567' ? body : null
    })
    expect(runningDownload.status).toBe('running')

    // 6. Task-scoped upload token is strictly rejected for another downloadId
    const wrongScopeRes = await apiFetch(`/api/downloads/${crypto.randomUUID()}/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${assignMessage.uploadToken}` },
      body: JSON.stringify({ fileName: 'fight-club.mkv', totalBytes: 12, partSizeBytes: 6 }),
    })
    expect(wrongScopeRes.status).toBe(403)
    expect(wrongScopeRes.headers.get('Content-Type')).toContain('application/problem+json')

    // 7. Create upload session (2 parts of 6 bytes each)
    const uploadRes = await apiFetch(`/api/downloads/${download.id}/uploads`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${assignMessage.uploadToken}`,
        'Idempotency-Key': 'upload-session-1',
      },
      body: JSON.stringify({
        fileName: 'fight-club.mkv',
        contentType: 'video/x-matroska',
        totalBytes: 12,
        partSizeBytes: 6,
      }),
    })
    expect(uploadRes.status).toBe(201)
    expect(uploadRes.headers.get('Location')).toContain(`/api/downloads/${download.id}/uploads/`)
    expect(uploadRes.headers.get('ETag')).toBeTruthy()
    expect(uploadRes.headers.get('Cache-Control')).toContain('no-transform')
    const uploadSession = (await uploadRes.json()) as {
      id: string
      objectKey: string
      partCount: number
      parts: Array<{ partNumber: number; url: string; method: 'PUT' }>
    }
    expect(uploadSession.partCount).toBe(2)
    expect(uploadSession.parts).toHaveLength(2)

    // 8. Upload Part 1 directly to presigned S3 URL
    const part1Grant = uploadSession.parts.find((p) => p.partNumber === 1)!
    const part1Put = await fetch(part1Grant.url, { method: 'PUT', body: 'hello ' })
    expect(part1Put.status).toBe(200)
    const part1Etag = part1Put.headers.get('ETag')!
    expect(part1Etag).toBeTruthy()

    // 9. Renew Part 2 grant via POST .../part-grants and upload Part 2 directly to S3
    const renewRes = await apiFetch(`/api/downloads/${download.id}/uploads/${uploadSession.id}/part-grants`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${assignMessage.uploadToken}` },
      body: JSON.stringify({ partNumbers: [2] }),
    })
    expect(renewRes.status).toBe(201)
    const renewed = (await renewRes.json()) as { grants: Array<{ partNumber: number; url: string }> }
    expect(renewed.grants).toHaveLength(1)

    const part2Put = await fetch(renewed.grants[0]!.url, { method: 'PUT', body: 'world!' })
    expect(part2Put.status).toBe(200)
    const part2Etag = part2Put.headers.get('ETag')!
    expect(part2Etag).toBeTruthy()

    // 10. Complete multipart upload via PUT .../completion
    const completeRes = await apiFetch(`/api/downloads/${download.id}/uploads/${uploadSession.id}/completion`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${assignMessage.uploadToken}` },
      body: JSON.stringify({
        parts: [
          { partNumber: 1, etag: part1Etag },
          { partNumber: 2, etag: part2Etag },
        ],
      }),
    })
    expect(completeRes.status).toBe(201)
    const completedUpload = (await completeRes.json()) as { status: string; resultEtag: string | null }
    expect(completedUpload.status).toBe('completed')
    expect(completedUpload.resultEtag).toBe('"complete-12"')

    // 11. Download is now completed and assembled bytes landed in S3 mock!
    const finalDlRes = await apiFetch(`/api/downloads/${download.id}`, { cookie })
    expect(finalDlRes.status).toBe(200)
    expect(await finalDlRes.json()).toMatchObject({
      status: 'completed',
      result: {
        objectId: uploadSession.objectKey,
        name: 'fight-club.mkv',
        targetFolder: 'media-bucket',
      },
    })

    const storedBytes = mockS3.storedObjects.get(uploadSession.objectKey)
    expect(storedBytes).toBeDefined()
    expect(new TextDecoder().decode(storedBytes)).toBe('hello world!')

    ws.close(1000, 'done')
  })
})
