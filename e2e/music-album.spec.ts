import { type ChildProcess, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { ensurePro } from './support/pro'
import { addKnabenIndexer, type Seeder, signIn, startAgent, startSeeder, type Video } from './support/stream-fixtures'

// The real chain for music: Request on an album page makes a request that fulfils itself; the
// real node built from downloader/ fetches the release from a loopback seeder; the Worker files
// the track under Music/Artist/Album (Year) and indexes it; the album then plays in the persistent
// mini player, which keeps playing on another page. Stood in for: the indexer, AirMeta's
// MusicBrainz mirror, and an S3 storage that keeps what is uploaded and serves it back.

const RELEASE_GROUP = 'b1392450-e666-3926-a536-22c65f834433'
const RELEASE = '0b6b4ba0-d36f-47bd-b4ea-6a5b91842d29'
const ARTIST = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const ALBUM_KEY = `musicbrainz:release-group:${RELEASE_GROUP}`
const TRACK_FILE = '02 - Paranoid Android.flac'
const TRACK_SECONDS = 40

test.describe.configure({ timeout: 6 * 60_000 })

test('a member gets an album, it downloads into the library and plays in the mini player across pages [spec: music/get-album-plays]', async ({
  page,
}) => {
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-music-e2e-'))
  const track = makeTrack(workDir, TRACK_FILE, TRACK_SECONDS)
  const seeder = await startSeeder(workDir, track, 64 * 1024, 8 * 1024 * 1024)
  const outside = await startOutsideServices(track, seeder)
  let agent: ChildProcess | null = null
  const agentLog: string[] = []
  let indexerId: string | undefined
  try {
    await signIn(page)
    await ensurePro(page)
    const api = page.request
    indexerId = await addKnabenIndexer(api, `${outside.origin}/knaben`)
    const storage = await api.post('/api/storages', {
      data: {
        name: 'Music E2E S3',
        kind: 's3',
        endpoint: `${outside.origin}/s3`,
        bucket: 'media',
        region: 'us-east-1',
        prefix: 'library',
        forcePathStyle: true,
        isDefault: true,
        isEnabled: true,
        credentials: { accessKeyId: 'e2e-access', secretAccessKey: 'e2e-secret-key' },
      },
    })
    expect(storage.status(), await storage.text()).toBe(201)
    const downloader = await api.post('/api/downloaders', {
      data: { description: 'Music E2E node', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true },
    })
    expect(downloader.status()).toBe(201)
    const downloaderId = (await downloader.json()).id as string
    const joinCode = await api.post(`/api/downloaders/${downloaderId}/join-codes`)
    expect(joinCode.status()).toBe(201)
    const { instanceUrl, joinCode: code } = await joinCode.json()
    agent = startAgent(workDir, `${instanceUrl}#${code}`, agentLog)
    await expect
      .poll(async () => (await (await api.get(`/api/downloaders/${downloaderId}/health`)).json()).status, {
        timeout: 60_000,
      })
      .toBe('online')

    // An earlier spec may have left the Worker's cloud listing cached without MusicBrainz; it
    // expires within a minute, after which the album is read from this spec's mirror.
    await expect
      .poll(async () => (await api.get(`/api/catalog/albums/${encodeURIComponent(ALBUM_KEY)}`)).status(), {
        timeout: 90_000,
        intervals: [3_000],
      })
      .toBe(200)

    // Request on the album page: the request is fulfilled automatically and its download completes.
    // The release holds one of the album's two songs, so the request stays open for the other.
    // The stub cloud listing can drop a connection; the page then says the provider is
    // unavailable until the listing is read again, so load it until it shows the album.
    await expect(async () => {
      await page.goto(`/music/albums/${RELEASE_GROUP}`)
      await expect(page.getByRole('heading', { level: 1, name: 'OK Computer' })).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 90_000, intervals: [3_000] })
    await page.getByRole('button', { name: 'Request', exact: true }).click()
    await expect
      .poll(
        async () => {
          const body = await (await api.get('/api/requests?include=download&page=1&pageSize=20')).json()
          const request = body.items.find((item: { mediaKey: string }) => item.mediaKey === ALBUM_KEY)
          if (request?.status === 'pending') await api.put(`/api/requests/${request.id}/approval`)
          return request?.download?.status
        },
        { timeout: 120_000, intervals: [2_000] },
      )
      .toBe('completed')
    expect(outside.searched.some((query) => query.includes('OK Computer'))).toBe(true)
    expect(outside.objects.has(`/s3/media/library/Music/Radiohead/OK Computer (1997)/${TRACK_FILE}`)).toBe(true)

    // The album is in the library and plays.
    await page.reload()
    const play = page.getByRole('button', { name: 'Play', exact: true })
    await expect(play).toBeVisible({ timeout: 30_000 })
    const tracks = page.getByRole('region', { name: 'Track list' })
    await expect(tracks.getByText('FLAC')).toHaveCount(1)
    // The release names its resolution, so the album says it.
    await expect(page.getByText(/FLAC 16-bit \/ 44\.1 kHz/)).toBeVisible()
    await play.click()
    const bar = page.getByRole('region', { name: 'Now playing' })
    await expect(bar.getByText('Paranoid Android')).toBeVisible()
    const audio = page.getByTestId('music-audio')
    await audio.evaluate((element: HTMLAudioElement) => {
      element.muted = true
    })
    await expect.poll(() => audio.evaluate((element: HTMLAudioElement) => element.currentTime)).toBeGreaterThan(1)

    // Another page: the bar stays and the song plays on from where it was.
    const before = await audio.evaluate((element: HTMLAudioElement) => element.currentTime)
    await page.getByRole('link', { name: 'Music', exact: true }).first().click()
    await expect(page.getByRole('link', { name: 'OK Computer' }).first()).toBeVisible()
    await expect(bar.getByText('Paranoid Android')).toBeVisible()
    await expect
      .poll(() => audio.evaluate((element: HTMLAudioElement) => element.currentTime))
      .toBeGreaterThan(before + 1)
  } catch (error) {
    if (agentLog.length) console.error(`--- agent log ---\n${agentLog.join('')}`)
    throw error
  } finally {
    agent?.kill('SIGKILL')
    seeder.process.kill('SIGKILL')
    await outside.close()
    rmSync(workDir, { recursive: true, force: true })
    if (indexerId) await page.request.delete(`/api/indexers/${indexerId}`)
  }
})

/** A FLAC test tone, the album's one track. */
function makeTrack(workDir: string, name: string, seconds: number): Video {
  const path = join(workDir, name)
  // biome-ignore format: one ffmpeg option per line
  const ffmpeg = spawnSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
    '-c:a', 'flac',
    path,
  ], { encoding: 'utf8' })
  if (ffmpeg.status !== 0) throw new Error(`ffmpeg failed: ${ffmpeg.error ?? ffmpeg.stderr}`)
  return { path, size: statSync(path).size }
}

interface OutsideServices {
  origin: string
  searched: string[]
  /** What the storage holds, by its path. */
  objects: Map<string, Buffer>
  close: () => Promise<void>
}

/**
 * The indexer, AirMeta's MusicBrainz mirror and S3, on the port the e2e runner reserved,
 * since the Worker reads the cloud's address from its configuration.
 */
async function startOutsideServices(track: Video, seeder: Seeder): Promise<OutsideServices> {
  const port = Number(process.env.E2E_OUTSIDE_PORT)
  if (!Number.isInteger(port) || port <= 0) throw new Error('E2E_OUTSIDE_PORT must be set by scripts/run-e2e.mjs.')
  const sockets = new Set<Socket>()
  const parts = new Map<string, Map<number, Buffer>>()
  const state: OutsideServices = {
    origin: `http://outside.localtest.me:${port}`,
    searched: [],
    objects: new Map(),
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
  const server: Server = createServer((req, res) => void handle(req, res).catch(() => res.destroy()))
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  return state

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://outside')
    const path = decodeURIComponent(url.pathname)
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks)
    const json = (status: number, payload: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(payload))
    }
    if (path === '/knaben') {
      state.searched.push((JSON.parse(body.toString() || '{}') as { query?: string }).query ?? '')
      return json(200, {
        hits: [
          {
            id: 'airkino-music-e2e',
            title: 'Radiohead - OK Computer (1997) [FLAC 16bit-44.1kHz]',
            hash: seeder.infoHash,
            magnetUrl: `magnet:?xt=urn:btih:${seeder.infoHash}&dn=${encodeURIComponent(TRACK_FILE)}&x.pe=${seeder.peer}`,
            bytes: track.size,
            seeders: 12,
            peers: 1,
            categoryId: [1000000],
          },
        ],
      })
    }
    if (path === '/v1/providers') {
      return json(200, {
        providers: [{ id: 'musicbrainz', name: 'MusicBrainz', basePath: '/v1/musicbrainz' }],
      })
    }
    if (path === `/v1/albums/${RELEASE_GROUP}`) {
      const edition = { mbid: RELEASE, title: 'OK Computer', date: '1997-05-21', country: null, status: 'Official' }
      return json(200, {
        requestedId: RELEASE_GROUP,
        releaseGroup: RELEASE_GROUP,
        title: 'OK Computer',
        artist: 'Radiohead',
        artists: [{ mbid: ARTIST, name: 'Radiohead', joinPhrase: '' }],
        firstReleaseDate: '1997-05-21',
        primaryType: 'Album',
        secondaryTypes: [],
        genres: ['alternative rock'],
        preferredRelease: { ...edition, barcode: null, label: null, catalogNumber: null, formats: ['CD'] },
        editions: [edition],
        discs: [{ discNumber: 1, title: null, format: 'CD' }],
        tracks: [
          {
            position: 1,
            discNumber: 1,
            title: 'Airbag',
            length: 284000,
            recording: '11111111-1111-4111-8111-111111111111',
          },
          {
            position: 2,
            discNumber: 1,
            title: 'Paranoid Android',
            length: TRACK_SECONDS * 1000,
            recording: '22222222-2222-4222-8222-222222222222',
          },
        ],
        imageUrl: null,
        thumbnailUrl: null,
        fallbackImageUrl: null,
        coverSource: null,
        backImageUrl: null,
        caaFrontAvailable: null,
        caaBackAvailable: null,
        deezer: null,
        degraded: false,
      })
    }
    if (path === `/v1/musicbrainz/release-group/${RELEASE_GROUP}`) {
      return json(200, {
        ...releaseGroup,
        'artist-credit': artistCredit,
        releases: [{ id: RELEASE, title: 'OK Computer', status: 'Official', date: '1997-05-21' }],
        genres: [{ name: 'alternative rock', count: 28 }],
      })
    }
    if (path === `/v1/musicbrainz/release/${RELEASE}`) {
      return json(200, {
        id: RELEASE,
        title: 'OK Computer',
        date: '1997-05-21',
        status: 'Official',
        'artist-credit': artistCredit,
        'release-group': releaseGroup,
        media: [
          {
            position: 1,
            format: 'CD',
            'track-count': 2,
            tracks: [
              { position: 1, number: '1', title: 'Airbag', length: 284000, recording: {} },
              { position: 2, number: '2', title: 'Paranoid Android', length: TRACK_SECONDS * 1000, recording: {} },
            ],
          },
        ],
      })
    }
    if (path === `/v1/musicbrainz/artist/${ARTIST}`) {
      return json(200, { id: ARTIST, name: 'Radiohead', type: 'Group', country: 'GB', 'life-span': { begin: '1991' } })
    }
    if (path === '/v1/musicbrainz/release-group') return json(200, { 'release-groups': [releaseGroup] })
    if (path.startsWith('/v1/')) return json(404, {})
    if (!path.startsWith('/s3')) return json(404, {})

    // S3, path style: multipart uploads are kept, and stored objects are served with ranges.
    if (req.method === 'POST' && url.searchParams.has('uploads')) {
      const uploadId = `music-${parts.size + 1}`
      parts.set(uploadId, new Map())
      res.writeHead(200, { 'Content-Type': 'application/xml' })
      return res.end(`<InitiateMultipartUploadResult><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`)
    }
    if (req.method === 'PUT' && url.searchParams.has('partNumber')) {
      parts.get(url.searchParams.get('uploadId') ?? '')?.set(Number(url.searchParams.get('partNumber')), body)
      res.writeHead(200, { ETag: `"part-${url.searchParams.get('partNumber')}"` })
      return res.end()
    }
    if (req.method === 'POST' && url.searchParams.has('uploadId')) {
      const uploaded = parts.get(url.searchParams.get('uploadId') ?? '') ?? new Map<number, Buffer>()
      state.objects.set(path, Buffer.concat([...uploaded.entries()].sort(([a], [b]) => a - b).map(([, part]) => part)))
      res.writeHead(200, { 'Content-Type': 'application/xml' })
      return res.end('<CompleteMultipartUploadResult><ETag>"done"</ETag></CompleteMultipartUploadResult>')
    }
    const object = state.objects.get(path)
    if (!object) return res.writeHead(404).end()
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
    const headers = { 'Content-Type': 'audio/flac', 'Accept-Ranges': 'bytes' }
    if (req.method === 'HEAD') {
      res.writeHead(200, { ...headers, 'Content-Length': String(object.length) })
      return res.end()
    }
    if (range) {
      const start = Number(range[1] || 0)
      const end = range[2] ? Math.min(Number(range[2]), object.length - 1) : object.length - 1
      res.writeHead(206, {
        ...headers,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${object.length}`,
      })
      return res.end(object.subarray(start, end + 1))
    }
    res.writeHead(200, { ...headers, 'Content-Length': String(object.length) })
    return res.end(object)
  }
}

const artistCredit = [{ name: 'Radiohead', joinphrase: '', artist: { id: ARTIST, name: 'Radiohead' } }]
const releaseGroup = {
  id: RELEASE_GROUP,
  title: 'OK Computer',
  'primary-type': 'Album',
  'first-release-date': '1997-05-21',
  'artist-credit': artistCredit,
}
