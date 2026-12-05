// What the streaming e2e specs share: signing in, a generated video, a
// loopback seeder for it, and the real node built from downloader/.

import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { type APIRequestContext, expect } from '@playwright/test'

/** The seeder's rate: several times the video's, well short of the whole file before a seek. */
export const SEED_BYTES_PER_SECOND = 768 * 1024

export { signIn } from './auth'

export async function addKnabenIndexer(api: APIRequestContext, endpoint: string): Promise<string> {
  const response = await api.post('/api/indexers', {
    data: { kind: 'knaben', endpoint, enabled: true, credentials: {}, options: {} },
  })
  expect(response.status()).toBe(201)
  const { id } = (await response.json()) as { id: string }
  return id
}

/** Starts the real node built from downloader/, joining with the join token on its first start. */
export function startAgent(workDir: string, joinToken: string, log: string[]): ChildProcess {
  const child = spawn(goBuild(workDir, './cmd/airkino-downloader'), [], {
    env: {
      ...process.env,
      AIRKINO_JOIN: joinToken,
      STATE_DIR: join(workDir, 'state'),
      DOWNLOAD_DIR: join(workDir, 'downloads'),
      LOG_LEVEL: 'info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const keep = (chunk: Buffer) => {
    log.push(chunk.toString())
    if (log.length > 400) log.shift()
  }
  child.stdout?.on('data', keep)
  child.stderr?.on('data', keep)
  return child
}

function goBuild(workDir: string, pkg: string): string {
  const binary = join(workDir, pkg.split('/').at(-1) as string)
  const build = spawnSync('go', ['build', '-o', binary, pkg], { cwd: resolve('downloader'), encoding: 'utf8' })
  if (build.status !== 0) throw new Error(`go build ${pkg} failed: ${build.stderr}`)
  return binary
}

export interface Video {
  path: string
  size: number
}

/** A VP8 WebM test card at a near-constant bitrate, with its seek index up front. */
export function makeVideo(workDir: string, name: string, seconds: number): Video {
  const path = join(workDir, name)
  // A small, low-frame-rate picture keeps encoding to a few seconds; heavy
  // noise still fills the constant 1000 kb/s, so the file is as large as a
  // real stream of that length and a seek lands on bytes not downloaded yet.
  // biome-ignore format: one ffmpeg option per line
  const ffmpeg = spawnSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=192x108:rate=6,noise=alls=60:allf=t',
    '-t', String(seconds),
    '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8',
    '-b:v', '1000k', '-minrate', '1000k', '-maxrate', '1000k', '-g', '12',
    '-an', '-cues_to_front', '1', '-reserve_index_space', '131072',
    path,
  ], { encoding: 'utf8' })
  if (ffmpeg.status !== 0) throw new Error(`ffmpeg failed: ${ffmpeg.error ?? ffmpeg.stderr}`)
  return { path, size: statSync(path).size }
}

export interface Seeder {
  process: ChildProcess
  infoHash: string
  peer: string
  /** The pieces a peer has asked for. */
  requested: Set<number>
  /** Lifts the rate limit once a test has proved what it needed it for. */
  unthrottle: () => void
}

/** Seeds the video from loopback, the torrent's only peer. */
export async function startSeeder(
  workDir: string,
  video: Video,
  pieceLength: number,
  bytesPerSecond = SEED_BYTES_PER_SECOND,
): Promise<Seeder> {
  const binary = goBuild(workDir, './internal/e2eseeder')
  const child = spawn(
    binary,
    ['-file', video.path, '-piece-length', String(pieceLength), '-rate', String(bytesPerSecond)],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const requested = new Set<number>()
  const lines = createInterface({ input: child.stdout as NonNullable<typeof child.stdout> })
  const ready = new Promise<{ infoHash: string; peer: string }>((done, fail) => {
    child.once('exit', (code) => fail(new Error(`the seeder exited with ${code}`)))
    lines.on('line', (line) => {
      const event = JSON.parse(line) as { requested?: number; infoHash?: string; peer?: string }
      if (event.requested !== undefined) requested.add(event.requested)
      else if (event.infoHash && event.peer) done({ infoHash: event.infoHash, peer: event.peer })
    })
  })
  const unthrottle = () => void child.stdin?.write('unthrottle\n')
  return { process: child, requested, unthrottle, ...(await ready) }
}
