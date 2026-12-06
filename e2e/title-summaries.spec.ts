import { expect, test } from '@playwright/test'
import type { MediaSearchItem } from '../shared/types/metadata'
import { signIn } from './support/auth'

const now = '2026-12-02T00:00:00.000Z'
const titles: MediaSearchItem[] = [741001, 741002, 741003].map((id, index) => ({
  id,
  kind: 'movie',
  title: `List Film ${index + 1}`,
  originalTitle: `List Film ${index + 1}`,
  overview: '',
  posterUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`,
  backdropUrl: null,
  releaseYear: '2026',
  rating: null,
  genres: [],
}))

test('Saved, Home and Downloads use their list responses for card details', async ({ page }, testInfo) => {
  await signIn(page)
  await page.goto('/settings')
  // A live connection resync is independent of the requests needed to render the cards.
  await page.routeWebSocket('**/api/live', (socket) => socket.close({ code: 1001 }))
  await page.route('https://image.tmdb.org/**', (route) => route.fulfill({ status: 204 }))
  await page.route('**/api/charts/screen-trending/entries?*', (route) =>
    route.fulfill({ json: { items: [], pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 1 } } }),
  )
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/')) requests.push(url.pathname + url.search)
  })
  await page.route('**/api/library/items?*', (route) =>
    route.fulfill({
      json: {
        items: titles.map((title) => ({
          ...title,
          mediaKey: `tmdb:movie:${title.id}`,
          libraryItemId: String(title.id),
          savedAt: now,
          watchedAt: null,
          updatedAt: now,
        })),
        pagination: { page: 1, pageSize: 100, totalItems: titles.length, totalPages: 1 },
      },
    }),
  )
  await page.route('**/api/playback/continue-watching?*', (route) =>
    route.fulfill({
      json: {
        items: titles.map((title) => ({
          kind: 'movie',
          tmdbId: title.id,
          title: title.title,
          backdropUrl: null,
          stillUrl: null,
          seasonNumber: null,
          episodeNumber: null,
          episodeTitle: null,
          positionSeconds: 100,
          durationSeconds: 1000,
          lastPlayedAt: now,
        })),
      },
    }),
  )
  await page.route('**/api/library/recent-titles?*', (route) =>
    route.fulfill({
      json: {
        items: titles.map((title) => ({
          mediaKey: `tmdb:movie:${title.id}`,
          kind: title.kind,
          id: title.id,
          addedAt: now,
          anime: false,
          media: { ...title, title: `Recent ${title.title}` },
          newEpisodes: null,
        })),
      },
    }),
  )
  await page.route('**/api/downloads?*', (route) => {
    const url = new URL(route.request().url())
    const items =
      url.searchParams.get('include') === 'media'
        ? titles.map((media) => ({
            id: String(media.id),
            media,
            resourceKey: `tmdb:movie:${media.id}`,
            resourceKind: 'torrent',
            downloaderId: 'fixture',
            downloaderName: 'Fixture',
            monitoringSupported: false,
            name: 'Release name',
            sourceType: 'magnet',
            status: 'completed',
            createdAt: now,
            updatedAt: now,
            progress: {
              downloadedBytes: 100,
              storageUploadedBytes: 100,
              totalBytes: 100,
              downloadBps: 0,
              storageUploadBps: 0,
            },
            result: null,
            error: null,
          }))
        : []
    return route.fulfill({ json: { items, pagination: { page: 1, totalItems: items.length, totalPages: 1 } } })
  })

  await page.goto('/films/saved')
  for (const title of titles) await expect(page.getByText(title.title, { exact: true })).toBeVisible()
  expect(requests.filter((path) => path.startsWith('/api/library/items?'))).toHaveLength(1)

  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await expect(page.getByRole('heading', { name: titles[0].title, exact: true })).toBeVisible()
  await expect(page.getByText(titles[1].title, { exact: true })).toBeVisible()
  await expect(page.getByText(`Recent ${titles[2].title}`, { exact: true })).toBeVisible()
  expect(requests.filter((path) => path.startsWith('/api/playback/continue-watching?'))).toHaveLength(1)
  expect(requests.filter((path) => path.startsWith('/api/library/recent-titles?'))).toHaveLength(1)

  await page.goto('/downloads')
  for (const title of titles) await expect(page.getByText(title.title, { exact: true })).toBeVisible()
  expect(requests.filter((path) => path.startsWith('/api/downloads?') && path.includes('include=media'))).toHaveLength(
    1,
  )

  await testInfo.attach('browser API requests', {
    body: JSON.stringify(requests, null, 2),
    contentType: 'application/json',
  })
  expect(requests.filter((path) => /\/api\/catalog\/(movies|series)\/\d+/.test(path))).toEqual([])
})
