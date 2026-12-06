import { env } from 'cloudflare:test'
import { app } from '@server/app'
import type { AdminDownloadTaskDetails, AdminDownloadTaskPage, DownloaderSummary } from '@shared/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { seedProLicense } from './pro-license'
import { sessionCookie, sessionInsert } from './sessions'

// These tests exercise what Community limits, so they run on Pro (ADR 0010).
beforeEach(seedProLicense)

const testEnv = {
  ...env,
  connectorCredentialsSecret: '0123456789abcdef0123456789abcdef',
  downloadResourceRefSecret: 'fedcba9876543210fedcba9876543210',
}

type Session = { userId: string; cookie: string }

function api(path: string, session: Session, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('cookie', session.cookie)
  if (init.body) headers.set('content-type', 'application/json')
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), testEnv)
}

async function signIn(name: string, role: 'user' | 'admin'): Promise<Session> {
  const userId = crypto.randomUUID()
  const token = crypto.randomUUID()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, role, disabled, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)`,
    ).bind(userId, name, role, Date.now(), Date.now()),
    sessionInsert(env.DB, userId, token),
  ])
  return { userId, cookie: await sessionCookie(token) }
}

async function createDownloader(admin: Session, description: string): Promise<string> {
  const response = await api('/api/downloaders', admin, {
    method: 'POST',
    body: JSON.stringify({ description, kind: 'airkino_agent', credentials: {}, options: {}, enabled: true }),
  })
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}

interface DownloadRow {
  userId: string
  downloaderId: string
  status: string
  title: string
  downloadedBytes?: number
  totalBytes?: number
  downloadBps?: number
  error?: string
  updatedAt?: string
  completedAt?: string
}

async function insertDownload(row: DownloadRow): Promise<string> {
  const id = crypto.randomUUID()
  const now = row.updatedAt ?? new Date().toISOString()
  await env.DB.prepare(
    `INSERT INTO downloads (id, user_id, idempotency_key, request_hash, resource_ref, resource_kind, resource_key,
       downloader_id, info_hash, spec_json, status, downloaded_bytes, total_bytes, download_bps, error,
       created_at, updated_at, completed_at)
     VALUES (?, ?, ?, 'hash', 'ref', 'release', 'tmdb:movie:1', ?, 'b3f1c2', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      row.userId,
      `key-${id}`,
      row.downloaderId,
      JSON.stringify({ sourceType: 'magnet', uri: 'magnet:?xt=urn:btih:b3f1c2', title: row.title }),
      row.status,
      row.downloadedBytes ?? 0,
      row.totalBytes ?? null,
      row.downloadBps ?? 0,
      row.error ?? null,
      Date.parse(now),
      Date.parse(now),
      row.completedAt ? Date.parse(row.completedAt) : null,
    )
    .run()
  return id
}

describe('Admin › Downloads (node tasks)', () => {
  it('lists every user’s downloads with requester, request and group counts, filtered by node and requester [spec: admin/download-tasks]', async () => {
    const admin = await signIn('Admin', 'admin')
    const mum = await signIn('妈妈', 'user')
    const nas = await createDownloader(admin, 'NAS')
    const office = await createDownloader(admin, 'Office')
    const indexer = await api('/api/indexers', admin, {
      method: 'POST',
      body: JSON.stringify({
        description: 'Knaben',
        kind: 'knaben',
        endpoint: 'https://knaben.test/v1',
        enabled: true,
        credentials: {},
        options: {},
      }),
    })
    expect(indexer.status).toBe(201)
    const { id: indexerId } = (await indexer.json()) as { id: string }

    const running = await insertDownload({
      userId: admin.userId,
      downloaderId: nas,
      status: 'running',
      title: 'Oppenheimer.2023.1080p.WEB-DL',
      downloadedBytes: 600,
      totalBytes: 1000,
      downloadBps: 120,
    })
    const done = await insertDownload({
      userId: admin.userId,
      downloaderId: office,
      status: 'completed',
      title: 'Poor.Things.2023.2160p',
      downloadedBytes: 3000,
      totalBytes: 3000,
      completedAt: new Date().toISOString(),
    })
    const failed = await insertDownload({
      userId: mum.userId,
      downloaderId: nas,
      status: 'failed',
      title: 'The.Zone.of.Interest.720p',
      error: 'No peers for magnet:?xt=urn:btih:secret&tr=https://tracker.example/passkey',
    })
    // An old download outside the 7-day window does not count towards this week.
    await insertDownload({
      userId: mum.userId,
      downloaderId: nas,
      status: 'completed',
      title: 'Old.Film',
      downloadedBytes: 99_999,
      totalBytes: 99_999,
      updatedAt: '2020-01-01T00:00:00.000Z',
      completedAt: '2020-01-01T00:00:00.000Z',
    })
    // Mum asked for the completed film; the administrator's download fulfils her request.
    await env.DB.prepare(
      `INSERT INTO requests (id, requested_by_user_id, media_key, status, download_id, release_title, release_indexer,
         release_grade, display_json, created_at, updated_at)
       VALUES (?, ?, 'tmdb:movie:792307', 'completed', ?, 'Poor.Things', ?, '4K REMUX', ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        mum.userId,
        done,
        indexerId,
        JSON.stringify({ title: '可怜的东西', year: '2023', imageUrl: 'https://image.test/poor.jpg' }),
        Date.now(),
        Date.now(),
      )
      .run()

    const all = await api('/api/node-tasks', admin)
    expect(all.status).toBe(200)
    const page = (await all.json()) as AdminDownloadTaskPage
    expect(page.counts).toEqual({ all: 4, active: 1, queued: 0, completed: 2, failed: 1 })
    const byId = new Map(page.items.map((item) => [item.id, item]))
    expect(byId.get(running)).toMatchObject({ requester: { id: admin.userId, name: 'Admin' }, request: null })
    expect(byId.get(done)).toMatchObject({
      downloaderName: 'Office',
      requester: { id: mum.userId, name: '妈妈' },
      request: {
        title: '可怜的东西',
        imageUrl: 'https://image.test/poor.jpg',
        grade: '4K REMUX',
        indexer: 'Knaben',
      },
    })
    expect(byId.get(failed)?.error).toBe('No peers for <magnet>')

    const mine = (await (await api(`/api/node-tasks?requesterId=${mum.userId}`, admin)).json()) as AdminDownloadTaskPage
    expect(mine.items.map((item) => item.id)).toEqual(expect.arrayContaining([done, failed]))
    expect(mine.items).toHaveLength(3)
    expect(mine.counts.all).toBe(3)

    const onNas = (await (
      await api(`/api/node-tasks?downloaderId=${nas}&group=failed`, admin)
    ).json()) as AdminDownloadTaskPage
    expect(onNas.items.map((item) => item.id)).toEqual([failed])
    expect(onNas.counts).toEqual({ all: 3, active: 1, queued: 0, completed: 1, failed: 1 })

    const detail = (await (await api(`/api/node-tasks/${failed}`, admin)).json()) as AdminDownloadTaskDetails
    expect(detail).toMatchObject({ id: failed, infoHash: 'b3f1c2', pieces: null, files: [], storage: null })
    expect((await api(`/api/node-tasks/${crypto.randomUUID()}`, admin)).status).toBe(404)

    const downloaders = (await (await api('/api/downloaders', admin)).json()) as { items: DownloaderSummary[] }
    expect(downloaders.items.find((item) => item.id === nas)?.activity).toEqual({
      activeCount: 1,
      unfinishedCount: 1,
      downloadBps: 120,
      weekBytes: 600,
    })
    expect(downloaders.items.find((item) => item.id === office)?.activity?.weekBytes).toBe(3000)
  })

  it('lets only administrators list every download, and lets them remove another user’s finished download [spec: admin/download-tasks]', async () => {
    const admin = await signIn('Admin', 'admin')
    const user = await signIn('小林', 'user')
    const downloaderId = await createDownloader(admin, 'NAS')
    const failed = await insertDownload({
      userId: user.userId,
      downloaderId,
      status: 'failed',
      title: 'Anatomy.of.a.Fall',
    })

    expect((await api('/api/node-tasks', user)).status).toBe(403)
    expect((await api(`/api/node-tasks/${failed}`, user)).status).toBe(403)

    const other = await signIn('Other', 'user')
    expect((await api(`/api/downloads/${failed}`, other, { method: 'DELETE' })).status).toBe(404)
    expect((await api(`/api/downloads/${failed}`, admin, { method: 'DELETE' })).status).toBe(204)
    expect((await api(`/api/downloads/${failed}`, user)).status).toBe(404)
  })
})
