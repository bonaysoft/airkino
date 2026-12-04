import { expect, test, type WebSocket, type WebSocketRoute } from '@playwright/test'
import { signIn } from './support/auth'

test('pushed progress and changes update the Downloads page, which does not poll while connected [spec: downloads/live-task-monitoring]', async ({
  page,
}) => {
  await signIn(page)
  const sockets: WebSocketRoute[] = []
  await page.routeWebSocket('**/api/live', (ws) => {
    sockets.push(ws)
  })
  // Every request for the task list counts; the header's per-status counts read the same fixture.
  let requests = 0
  let completed = false
  await page.route(/\/api\/downloads(?:\?.*)?$/, async (route) => {
    requests += 1
    const url = new URL(route.request().url())
    const status = url.searchParams.get('status')
    const pageSize = Number(url.searchParams.get('pageSize'))
    const item = download(completed ? 1_000 : 100, completed)
    const items = !status || status === item.status ? [item] : []
    await route.fulfill({
      json: { items, pagination: { page: 1, pageSize, totalItems: items.length, totalPages: 1 } },
    })
  })

  await page.goto('/downloads')
  await expect(page.getByText('128 B/s · 10%', { exact: true })).toBeVisible()
  await expect.poll(() => sockets.length).toBeGreaterThan(0)
  // The connection opening reads the page once more; after that it settles.
  await page.waitForTimeout(1_000)
  const settled = requests

  for (const ws of sockets) ws.send(JSON.stringify(progress(250, 512)))
  await expect(page.getByText('512 B/s · 25%', { exact: true })).toBeVisible()
  expect(requests).toBe(settled)

  await page.waitForTimeout(6_000)
  expect(requests).toBe(settled)

  completed = true
  for (const ws of sockets) ws.send(JSON.stringify({ type: 'download.changed', id: 'download-1' }))
  await expect(page.getByText('100%', { exact: true })).toBeVisible()
  await expect(page.getByText('0 active · ↓ 0 B/s', { exact: true })).toBeVisible()
  expect(requests).toBeGreaterThan(settled)
})

test('a signed-in page holds its live connection to the server open [spec: downloads/live-connection]', async ({
  page,
}) => {
  const sockets: WebSocket[] = []
  page.on('websocket', (ws) => {
    if (new URL(ws.url()).pathname === '/api/live') sockets.push(ws)
  })
  await signIn(page)
  await page.waitForTimeout(2_000)
  // Development mounts effects twice, so an earlier connection may have been closed on purpose.
  expect(sockets.filter((socket) => !socket.isClosed())).toHaveLength(1)
})

function progress(downloadedBytes: number, downloadBps: number) {
  return {
    type: 'download.progress',
    id: 'download-1',
    stage: 'downloading',
    downloadedBytes,
    storageUploadedBytes: 0,
    totalBytes: 1_000,
    downloadBps,
    storageUploadBps: 0,
  }
}

function download(downloadedBytes: number, completed: boolean) {
  return {
    id: 'download-1',
    resourceRef: 'torrent-ref:v1:e2e',
    resourceKind: 'search_result',
    resourceKey: 'tmdb:movie:550',
    downloaderId: 'zpan-1',
    downloaderName: 'ZPan',
    downloaderKind: 'airkino_agent',
    managementSupported: true,
    monitoringSupported: true,
    submissionRecoverySupported: true,
    pollingRequired: !completed,
    sourceType: 'magnet',
    name: 'Live Fixture',
    targetFolder: '/media/Movies',
    category: 'airkino:movie',
    tags: ['mediaKey=tmdb:movie:550'],
    status: completed ? 'completed' : 'running',
    stage: completed ? null : 'downloading',
    externalTaskId: 'zpan-task-1',
    downstreamStatus: completed ? 'completed' : 'running',
    progress: {
      downloadedBytes,
      storageUploadedBytes: completed ? 1_000 : 0,
      totalBytes: 1_000,
      downloadBps: completed ? 0 : downloadedBytes === 100 ? 128 : 512,
      storageUploadBps: 0,
    },
    result: completed ? { objectId: 'object-1', name: 'Live Fixture', targetFolder: '/media/Movies' } : null,
    error: null,
    createdAt: '2026-08-05T00:00:00.000Z',
    updatedAt: new Date().toISOString(),
    completedAt: completed ? new Date().toISOString() : null,
    links: {},
  }
}
