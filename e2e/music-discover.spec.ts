import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { signIn } from './support/auth'

test('opens a cold Discover chart with its titles and artwork [spec: music/charts-from-snapshot]', async ({ page }) => {
  const upstream: string[] = []
  const cover = 'https://covers.e2e.test/radiohead.svg'
  await page.route(cover, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/></svg>',
    }),
  )
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/v1/providers') {
      response.end(
        JSON.stringify({ providers: [{ id: 'musicbrainz', name: 'MusicBrainz', basePath: '/v1/musicbrainz' }] }),
      )
      return
    }
    if (request.url?.startsWith('/v1/charts/deezer/artists?')) {
      upstream.push(request.url)
      response.end(
        JSON.stringify({
          items: [
            {
              rank: 1,
              id: '399',
              title: null,
              artist: 'Radiohead',
              source: 'deezer',
              type: 'artist',
              imageUrl: cover,
              musicbrainz: null,
            },
          ],
          pagination: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
        }),
      )
      return
    }
    response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(Number(process.env.E2E_OUTSIDE_PORT), '127.0.0.1', resolve))
  try {
    await signIn(page)
    await page.goto('/music/discover?kind=artists&chart=top')
    const artist = page.getByRole('link', { name: 'Radiohead' })
    await expect(artist).toHaveAttribute('href', '/music/artists/deezer-399')
    await expect(artist.locator('img')).toHaveAttribute('src', cover)
    expect(upstream).toHaveLength(1)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
