#!/usr/bin/env node
/**
 * Full-chain self-hosted container E2E verification:
 *   Local Knaben test source -> Airkino (Vite + Workers + D1 + DownloaderHub DO)
 *   -> Real `downloader/` Docker container (BitTorrent engine + organizer + multipart uploader)
 *   -> Airkino `/api/downloads/{downloadId}/uploads` -> direct PUT to MinIO (S3)
 *   -> `PUT .../completion` -> Airkino reports `completed` + SHA-256 object integrity verified.
 *
 * Requirements: Docker daemon running, Node.js >= 24, pnpm.
 * Usage: node scripts/e2e-self-hosted-stack.mjs
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MINIO_IMAGE = process.env.E2E_MINIO_IMAGE ?? 'cgr.dev/chainguard/minio:latest'
const DOWNLOADER_IMAGE = process.env.E2E_DOWNLOADER_IMAGE ?? 'airkino-agent:e2e-local'
const MINIO_ACCESS_KEY = 'airkino-e2e-minio'
const MINIO_SECRET_KEY = 'airkino-e2e-minio-secret-key'
const MINIO_BUCKET = 'airkino-media'
const MINIO_REGION = 'us-east-1'
const STORAGE_PREFIX = 'e2e-library'
const PART_SIZE_BYTES = 5 * 1024 * 1024 // 5 MiB (S3/MinIO minimum non-final part size)
const PAYLOAD_BYTES = 6 * 1024 * 1024 + 131_072 // ~6.125 MiB -> exercises 2-part multipart upload
const RAW_FILE_NAME = 'Big.Buck.Bunny.2008.1080p.WEB-DL.mkv'

const runId = `${process.pid}-${Date.now()}`
const minioContainer = `airkino-e2e-minio-${runId}`
const downloaderContainer = `airkino-e2e-downloader-${runId}`
const persistPath = mkdtempSync(join(tmpdir(), 'airkino-self-hosted-e2e-'))

const children = []
let sourceServer = null
let failed = false

async function main() {
  ensureDockerReady()

  const appPort = await availablePort()
  const oidcPort = await availablePort()
  const minioPort = await availablePort()
  const sourcePort = await availablePort()

  const appOrigin = `http://airkino.localtest.me:${appPort}`
  const oidcIssuer = `http://localhost:${oidcPort}`
  const minioEndpoint = `http://minio.localtest.me:${minioPort}`
  const sourceBaseUrl = `http://source.localtest.me:${sourcePort}`

  // Deterministic binary payload + real BEP-19 WebSeed .torrent so the agent downloads and piece-verifies locally.
  const payload = createDeterministicPayload(PAYLOAD_BYTES)
  const expectedSha256 = sha256Hex(payload)
  const webSeedUrl = `${sourceBaseUrl}/files/${encodeURIComponent(RAW_FILE_NAME)}`
  const { torrentBytes, infoHash: expectedInfoHash } = buildWebSeedTorrent(RAW_FILE_NAME, payload, webSeedUrl)
  log(`Generated test media payload (${payload.length} bytes, sha256=${expectedSha256}, infoHash=${expectedInfoHash})`)

  // 1. Build real downloader/ Docker image.
  log(`Building real downloader/ Docker image (${DOWNLOADER_IMAGE})...`)
  runSync('docker', ['build', '-t', DOWNLOADER_IMAGE, 'downloader'])

  // 2. Start ephemeral MinIO container.
  log(`Starting MinIO container (${minioContainer}) on port ${minioPort}...`)
  runSync('docker', [
    'run',
    '-d',
    '--rm',
    '--name',
    minioContainer,
    '-p',
    `${minioPort}:9000`,
    '-e',
    `MINIO_ROOT_USER=${MINIO_ACCESS_KEY}`,
    '-e',
    `MINIO_ROOT_PASSWORD=${MINIO_SECRET_KEY}`,
    MINIO_IMAGE,
    'server',
    '/data',
  ])
  await waitForHttp(`${minioEndpoint}/minio/health/live`, 30_000, 'MinIO')
  await createMinioBucket(minioEndpoint, MINIO_BUCKET)
  log(`MinIO ready and bucket "${MINIO_BUCKET}" created.`)

  // 3. Start local test source (Knaben-compatible search API + HTTP media payload server).
  const sourceHits = { knabenSearches: 0, fileDownloads: 0 }
  sourceServer = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? '/', sourceBaseUrl)
    if (req.method === 'POST' && url.pathname === '/knaben') {
      await drain(req)
      sourceHits.knabenSearches += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          hits: [
            {
              id: 'e2e-hit-1',
              title: 'Big Buck Bunny (2008) 1080p WEB-DL',
              link: `${sourceBaseUrl}/torrents/big-buck-bunny.torrent`,
              bytes: payload.length,
              seeders: 42,
              peers: 50,
              date: '2026-01-01T00:00:00Z',
              tracker: 'e2e-local-knaben',
              categoryId: [3000000],
            },
          ],
        }),
      )
      return
    }
    if (req.method === 'GET' && url.pathname === '/torrents/big-buck-bunny.torrent') {
      res.writeHead(200, {
        'content-type': 'application/x-bittorrent',
        'content-length': String(torrentBytes.length),
      })
      res.end(torrentBytes)
      return
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === `/files/${encodeURIComponent(RAW_FILE_NAME)}`) {
      if (req.method === 'GET') sourceHits.fileDownloads += 1
      const rangeHeader = req.headers.range
      if (req.method === 'GET' && rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [startRaw, endRaw] = rangeHeader.slice('bytes='.length).split('-')
        const start = Number(startRaw)
        const end = endRaw ? Number(endRaw) : payload.length - 1
        const slice = payload.subarray(start, end + 1)
        res.writeHead(206, {
          'content-type': 'video/x-matroska',
          'content-length': String(slice.length),
          'content-range': `bytes ${start}-${end}/${payload.length}`,
          'accept-ranges': 'bytes',
        })
        res.end(slice)
        return
      }
      res.writeHead(200, {
        'content-type': 'video/x-matroska',
        'content-length': String(payload.length),
        'accept-ranges': 'bytes',
      })
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(payload)
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not_found' }))
  })
  await new Promise((resolve, reject) => {
    sourceServer.once('error', reject)
    sourceServer.listen({ port: sourcePort, host: '::', ipv6Only: false }, resolve)
  })
  log(`Local Knaben + media test source listening on ${sourceBaseUrl}`)

  // 4. Start fake OIDC provider & isolated Airkino Worker (wrangler dev + local D1 + DownloaderHub DO).
  const oidcLogs = []
  const oidcChild = spawnBackground(
    'node',
    ['scripts/fake-oidc-provider.mjs'],
    {
      ...process.env,
      FAKE_OIDC_PORT: String(oidcPort),
      FAKE_OIDC_APP_ORIGIN: appOrigin,
    },
    oidcLogs,
  )
  children.push(oidcChild)
  await waitForHttp(`${oidcIssuer}/.well-known/openid-configuration`, 20_000, 'Fake OIDC provider')

  const e2eVars = {
    PUBLIC_APP_ORIGIN: appOrigin,
    OIDC_ISSUER: oidcIssuer,
    OIDC_CLIENT_ID: 'airkino-e2e-client',
    OIDC_CLIENT_SECRET: '',
    OIDC_ADMIN_SUBJECTS: 'e2e-admin',
    OIDC_LEGACY_BINDINGS_JSON: '[]',
    CONNECTOR_CREDENTIALS_SECRET: 'e2e-independent-connector-secret-32-chars',
    MUSIC_AUTO_TAGGING_ENABLED: 'false',
    DOWNLOAD_RESOURCE_REF_SECRET: 'e2e-download-resource-ref-secret',
  }
  log('Applying local D1 migrations to isolated persist dir...')
  runSync('pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'airkino', '--local', '--persist-to', persistPath], {
    ...process.env,
    CI: 'true',
  })

  log(`Starting Airkino Worker on ${appOrigin}...`)
  const airkinoLogs = []
  const varArgs = Object.entries(e2eVars).flatMap(([k, v]) => ['--var', `${k}:${v}`])
  const airkinoChild = spawnBackground(
    'pnpm',
    [
      'exec',
      'wrangler',
      'dev',
      '--local',
      '--ip',
      '::',
      '--port',
      String(appPort),
      '--persist-to',
      persistPath,
      '--assets',
      'public',
      '--show-interactive-dev-session=false',
      ...varArgs,
    ],
    {
      ...process.env,
      CI: 'true',
    },
    airkinoLogs,
  )
  children.push(airkinoChild)
  try {
    await waitForHttp(`${appOrigin}/api/health`, 60_000, 'Airkino server')
  } catch (err) {
    if (airkinoLogs.length) console.error(`\n--- Airkino logs ---\n${airkinoLogs.join('')}`)
    if (oidcLogs.length) console.error(`\n--- OIDC logs ---\n${oidcLogs.join('')}`)
    throw err
  }
  log('Airkino server is healthy.')

  // 5. Authenticate as e2e-admin via full Authorization Code + PKCE S256 OIDC flow.
  const cookieHeader = await loginViaOidc(appOrigin)
  log('Authenticated as e2e-admin via OIDC.')

  // 6. Point built-in Knaben indexer to our local Knaben test source.
  const indexersRes = await apiJson(appOrigin, cookieHeader, 'GET', '/api/indexers')
  assert(indexersRes.status === 200, `GET /api/indexers failed: ${indexersRes.status}`)
  const builtinKnaben = indexersRes.body.items.find((item) => item.id === 'builtin-knaben')
  assert(builtinKnaben, 'Expected built-in Knaben indexer to exist by default')
  const patchKnaben = await apiJson(
    appOrigin,
    cookieHeader,
    'PATCH',
    '/api/indexers/builtin-knaben',
    { endpoint: `${sourceBaseUrl}/knaben`, enabled: true },
    { 'Content-Type': 'application/merge-patch+json' },
  )
  assert(patchKnaben.status === 200, `PATCH /api/indexers/builtin-knaben failed: ${patchKnaben.status}`)
  log('Pointed built-in Knaben indexer to local Knaben test source.')

  // 7. Create MinIO S3 storage and probe health.
  const createStorageRes = await apiJson(appOrigin, cookieHeader, 'POST', '/api/storages', {
    name: 'Local MinIO E2E',
    kind: 's3',
    endpoint: minioEndpoint,
    bucket: MINIO_BUCKET,
    region: MINIO_REGION,
    prefix: STORAGE_PREFIX,
    forcePathStyle: true,
    isDefault: true,
    isEnabled: true,
    credentials: {
      accessKeyId: MINIO_ACCESS_KEY,
      secretAccessKey: MINIO_SECRET_KEY,
    },
  })
  assert(createStorageRes.status === 201, `POST /api/storages failed: ${createStorageRes.status} ${JSON.stringify(createStorageRes.body)}`)
  const storageId = createStorageRes.body.id
  const storageHealth = await apiJson(appOrigin, cookieHeader, 'GET', `/api/storages/${storageId}/health`)
  assert(storageHealth.status === 200 && storageHealth.body.status === 'online', `MinIO storage health check failed: ${JSON.stringify(storageHealth.body)}`)
  log(`Created and verified S3 storage (${storageId}, online).`)

  // 8. Create airkino_agent downloader and issue a one-time join code.
  const createDownloaderRes = await apiJson(appOrigin, cookieHeader, 'POST', '/api/downloaders', {
    description: 'Docker E2E Airkino Agent',
    kind: 'airkino_agent',
    credentials: {},
    options: {},
    enabled: true,
  })
  assert(createDownloaderRes.status === 201, `POST /api/downloaders failed: ${createDownloaderRes.status}`)
  const downloaderId = createDownloaderRes.body.id

  const joinCodeRes = await apiJson(appOrigin, cookieHeader, 'POST', `/api/downloaders/${downloaderId}/join-codes`)
  assert(joinCodeRes.status === 201, `POST /api/downloaders/${downloaderId}/join-codes failed: ${joinCodeRes.status}`)
  const { joinCode, instanceUrl } = joinCodeRes.body
  assert(joinCode && instanceUrl, `Expected joinCode and instanceUrl, got ${JSON.stringify(joinCodeRes.body)}`)
  log(`Created airkino_agent downloader (${downloaderId}) and issued a join code.`)

  // 9. Start real downloader/ Docker container, which joins with the join token and dials DownloaderHub DO.
  log(`Starting real downloader/ container (${downloaderContainer})...`)
  runSync('docker', [
    'run',
    '-d',
    '--rm',
    '--name',
    downloaderContainer,
    '--add-host=airkino.localtest.me:host-gateway',
    '--add-host=minio.localtest.me:host-gateway',
    '--add-host=source.localtest.me:host-gateway',
    '-e',
    `AIRKINO_JOIN=${instanceUrl}#${joinCode}`,
    '-e',
    `PART_SIZE_BYTES=${PART_SIZE_BYTES}`,
    '-e',
    'LOG_LEVEL=debug',
    DOWNLOADER_IMAGE,
  ])

  await waitUntil(
    async () => {
      const health = await apiJson(appOrigin, cookieHeader, 'GET', `/api/downloaders/${downloaderId}/health`)
      return health.status === 200 && health.body.status === 'online'
    },
    30_000,
    500,
    'airkino_agent WebSocket session to report online',
  )
  log('Real downloader/ container connected over WS and DownloaderHub reports online.')

  // 10. Search torrents via Knaben -> resolve torrent detail -> obtain resourceRef.
  const searchRes = await apiJson(appOrigin, cookieHeader, 'GET', '/api/torrents?q=Big+Buck+Bunny')
  assert(searchRes.status === 200, `GET /api/torrents failed: ${searchRes.status} ${JSON.stringify(searchRes.body)}`)
  assert(searchRes.body.items.length >= 1, 'Expected at least 1 torrent candidate from Knaben test source')
  assert(sourceHits.knabenSearches >= 1, 'Expected local Knaben test source to be queried')
  const candidate = searchRes.body.items[0]

  const detailRes = await apiJson(appOrigin, cookieHeader, 'GET', `/api/torrents/${encodeURIComponent(candidate.id)}`)
  assert(detailRes.status === 200 && detailRes.body.resourceRef, `GET /api/torrents/:id failed: ${detailRes.status}`)
  const resourceRef = detailRes.body.resourceRef
  log(`Searched Knaben test source and resolved candidate "${candidate.title}".`)

  // 11. Submit download targeting airkino_agent + MinIO S3 storage.
  const createDownloadRes = await apiJson(
    appOrigin,
    cookieHeader,
    'POST',
    '/api/downloads',
    {
      resourceRef,
      downloaderId,
      storageId,
    },
    { 'Idempotency-Key': `e2e-self-hosted-${runId}` },
  )
  assert(createDownloadRes.status === 201, `POST /api/downloads failed: ${createDownloadRes.status} ${JSON.stringify(createDownloadRes.body)}`)
  const downloadId = createDownloadRes.body.id
  log(`Dispatched download (${downloadId}) through DownloaderHub DO to container.`)

  // 12. Wait for real downloader/ container to download via its BitTorrent engine, organize, multipart-upload to MinIO, and complete.
  let finalDownload = null
  await waitUntil(
    async () => {
      const res = await apiJson(appOrigin, cookieHeader, 'GET', `/api/downloads/${downloadId}`)
      if (res.status !== 200) return false
      finalDownload = res.body
      if (finalDownload.status === 'failed' || finalDownload.status === 'canceled') {
        throw new Error(`Download entered terminal failure state: ${JSON.stringify(finalDownload)}`)
      }
      return finalDownload.status === 'completed'
    },
    90_000,
    500,
    'download to complete end-to-end',
  )

  assert(finalDownload.status === 'completed', `Expected completed status, got ${finalDownload.status}`)
  assert(finalDownload.result?.objectId, `Expected result.objectId, got ${JSON.stringify(finalDownload.result)}`)
  assert(finalDownload.result?.targetFolder === MINIO_BUCKET, `Expected bucket ${MINIO_BUCKET}, got ${finalDownload.result?.targetFolder}`)
  assert(
    finalDownload.progress?.storageUploadedBytes === payload.length,
    `Expected storageUploadedBytes=${payload.length}, got ${finalDownload.progress?.storageUploadedBytes}`,
  )
  assert(sourceHits.fileDownloads >= 1, 'Expected the container to fetch payload from local test source')

  // 13. Read the assembled object directly from MinIO and verify byte length + SHA-256 integrity.
  const objectKey = finalDownload.result.objectId
  const downloadedObj = await getMinioObject(minioEndpoint, MINIO_BUCKET, objectKey)
  const actualSha256 = sha256Hex(downloadedObj)
  assert(
    downloadedObj.length === payload.length,
    `MinIO object byte length mismatch: expected ${payload.length}, got ${downloadedObj.length}`,
  )
  assert(actualSha256 === expectedSha256, `MinIO object SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`)

  // 14. Verify downloader container logs show organized upload & completion.
  const containerLogs = spawnSync('docker', ['logs', downloaderContainer], { encoding: 'utf8' }).stdout
  assert(containerLogs.includes('uploading organized media'), 'Expected downloader container to run media organizer')
  assert(containerLogs.includes('task completed'), 'Expected downloader container to log task completion')

  log('=================================================================')
  log('PASS: Full-chain self-hosted container E2E verification succeeded')
  log(`  Download ID : ${downloadId}`)
  log(`  Object Key  : ${MINIO_BUCKET}/${objectKey}`)
  log(`  File Name   : ${finalDownload.result.name}`)
  log(`  Size (bytes): ${downloadedObj.length} (multipart ${PART_SIZE_BYTES} B/part)`)
  log(`  SHA-256     : ${actualSha256} (exact match)`)
  log('=================================================================')
}

try {
  await main()
} catch (error) {
  failed = true
  console.error(`\n[e2e-self-hosted] FAILED: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  dumpContainerLogs(downloaderContainer)
  dumpContainerLogs(minioContainer)
  process.exitCode = 1
} finally {
  cleanup()
  process.exit(failed ? 1 : 0)
}

function cleanup() {
  for (const name of [downloaderContainer, minioContainer]) {
    spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' })
  }
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGKILL')
    }
  }
  if (sourceServer) {
    sourceServer.close()
  }
  rmSync(persistPath, { recursive: true, force: true })
  if (failed) {
    log('Cleaned up containers and temporary state after failure.')
  }
}

function dumpContainerLogs(name) {
  const res = spawnSync('docker', ['logs', '--tail', '80', name], { encoding: 'utf8' })
  if (res.status === 0 && (res.stdout || res.stderr)) {
    console.error(`\n--- docker logs ${name} ---\n${res.stdout}${res.stderr}`)
  }
}

function ensureDockerReady() {
  const res = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8' })
  if (res.status !== 0) {
    throw new Error(`Docker daemon is not available: ${res.stderr.trim() || res.stdout.trim()}`)
  }
  log(`Docker daemon ready (v${res.stdout.trim()}).`)
}

function runSync(command, args, env = process.env) {
  const res = spawnSync(command, args, { env, stdio: 'inherit' })
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${command} ${args.join(' ')}`)
  }
}

function spawnBackground(command, args, env, logBuf) {
  const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (chunk) => {
    if (logBuf) {
      logBuf.push(chunk.toString())
      if (logBuf.length > 200) logBuf.shift()
    }
    if (process.env.E2E_VERBOSE === '1') process.stdout.write(chunk)
  })
  child.stderr.on('data', (chunk) => {
    if (logBuf) {
      logBuf.push(chunk.toString())
      if (logBuf.length > 200) logBuf.shift()
    }
    if (process.env.E2E_VERBOSE === '1') process.stderr.write(chunk)
  })
  return child
}

async function loginViaOidc(appOrigin) {
  const cookies = new Map()
  let nextUrl = `${appOrigin}/auth/login`
  for (let hop = 0; hop < 8; hop += 1) {
    const res = await fetch(nextUrl, {
      redirect: 'manual',
      headers: cookies.size > 0 ? { Cookie: formatCookieHeader(cookies) } : {},
    })
    collectCookies(res, cookies)
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      assert(location, `Expected Location header on redirect from ${nextUrl}`)
      nextUrl = new URL(location, nextUrl).toString()
      if (nextUrl.startsWith(appOrigin) && !nextUrl.includes('/auth/')) {
        break
      }
      continue
    }
    break
  }
  const cookieHeader = formatCookieHeader(cookies)
  const me = await apiJson(appOrigin, cookieHeader, 'GET', '/api/config')
  assert(me.status === 200, `Expected /api/config 200 after OIDC login, got ${me.status} ${JSON.stringify(me.body)}`)
  return cookieHeader
}

function collectCookies(res, cookies) {
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  for (const raw of setCookies) {
    const pair = raw.split(';', 1)[0]
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const name = pair.slice(0, eq).trim()
    const value = pair.slice(eq + 1).trim()
    if (!value) cookies.delete(name)
    else cookies.set(name, value)
  }
}

function formatCookieHeader(cookies) {
  return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

async function apiJson(origin, cookieHeader, method, path, body, extraHeaders = {}) {
  const headers = {
    Accept: 'application/json',
    Cookie: cookieHeader,
    ...extraHeaders,
  }
  if (body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }
  const res = await fetch(`${origin}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let parsed = null
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    parsed = text
  }
  return { status: res.status, headers: res.headers, body: parsed }
}

async function createMinioBucket(endpoint, bucket) {
  const res = await signedS3Request({
    method: 'PUT',
    endpoint,
    path: `/${bucket}`,
    region: MINIO_REGION,
    accessKeyId: MINIO_ACCESS_KEY,
    secretAccessKey: MINIO_SECRET_KEY,
  })
  if (res.status !== 200 && res.status !== 409) {
    throw new Error(`Failed to create MinIO bucket "${bucket}": ${res.status} ${await res.text()}`)
  }
}

async function getMinioObject(endpoint, bucket, objectKey) {
  const encodedPath = `/${bucket}/${objectKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')}`
  const res = await signedS3Request({
    method: 'GET',
    endpoint,
    path: encodedPath,
    region: MINIO_REGION,
    accessKeyId: MINIO_ACCESS_KEY,
    secretAccessKey: MINIO_SECRET_KEY,
  })
  if (res.status !== 200) {
    throw new Error(`Failed to GET MinIO object ${encodedPath}: ${res.status} ${await res.text()}`)
  }
  return Buffer.from(await res.arrayBuffer())
}

async function signedS3Request({ method, endpoint, path, region, accessKeyId, secretAccessKey }) {
  const url = new URL(path, endpoint)
  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/gu, '')
  const dateStamp = amzDate.slice(0, 8)
  const payloadHash = sha256Hex(Buffer.alloc(0))
  const host = url.host

  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [method, url.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(Buffer.from(canonicalRequest))].join('\n')

  const kDate = hmacSha256(Buffer.from(`AWS4${secretAccessKey}`), dateStamp)
  const kRegion = hmacSha256(kDate, region)
  const kService = hmacSha256(kRegion, 's3')
  const kSigning = hmacSha256(kService, 'aws4_request')
  const signature = hmacSha256(kSigning, stringToSign).toString('hex')

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  return fetch(url.toString(), {
    method,
    headers: {
      Host: host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization,
    },
  })
}

function createDeterministicPayload(sizeBytes) {
  const buf = Buffer.allocUnsafe(sizeBytes)
  const seed = randomBytes(32)
  for (let offset = 0; offset < sizeBytes; offset += 32) {
    const remaining = Math.min(32, sizeBytes - offset)
    seed.copy(buf, offset, 0, remaining)
    seed[0] = (seed[0] + 1) & 0xff
    seed[1] = (seed[1] + (offset & 0xff)) & 0xff
  }
  return buf
}

function buildWebSeedTorrent(fileName, payload, webSeedUrl) {
  const pieceLength = 262_144
  const pieceHashes = []
  for (let offset = 0; offset < payload.length; offset += pieceLength) {
    const chunk = payload.subarray(offset, Math.min(offset + pieceLength, payload.length))
    pieceHashes.push(createHash('sha1').update(chunk).digest())
  }
  const pieces = Buffer.concat(pieceHashes)
  const infoDict = bencode({
    length: payload.length,
    name: fileName,
    'piece length': pieceLength,
    pieces,
  })
  const infoHash = createHash('sha1').update(infoDict).digest('hex')
  const torrentBytes = Buffer.concat([
    Buffer.from('d'),
    bencode('info'),
    infoDict,
    bencode('url-list'),
    bencode(webSeedUrl),
    Buffer.from('e'),
  ])
  return { torrentBytes, infoHash }
}

function bencode(value) {
  if (typeof value === 'number') {
    return Buffer.from(`i${Math.trunc(value)}e`)
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.concat([Buffer.from(`${value.length}:`), value])
  }
  if (typeof value === 'string') {
    const buf = Buffer.from(value, 'utf8')
    return Buffer.concat([Buffer.from(`${buf.length}:`), buf])
  }
  if (Array.isArray(value)) {
    return Buffer.concat([Buffer.from('l'), ...value.map(bencode), Buffer.from('e')])
  }
  const keys = Object.keys(value).sort()
  const parts = [Buffer.from('d')]
  for (const key of keys) {
    parts.push(bencode(key), bencode(value[key]))
  }
  parts.push(Buffer.from('e'))
  return Buffer.concat(parts)
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data).digest()
}

async function waitForHttp(url, timeoutMs, label) {
  await waitUntil(
    async () => {
      try {
        const res = await fetch(url)
        return res.ok
      } catch {
        return false
      }
    },
    timeoutMs,
    400,
    `${label} (${url})`,
  )
}

async function waitUntil(predicate, timeoutMs, intervalMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`)
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('Could not allocate an ephemeral port.'))
        return
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)))
    })
  })
}

function drain(req) {
  return new Promise((resolve, reject) => {
    req.resume()
    req.once('end', resolve)
    req.once('error', reject)
  })
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function log(message) {
  console.log(`[e2e-self-hosted] ${message}`)
}
