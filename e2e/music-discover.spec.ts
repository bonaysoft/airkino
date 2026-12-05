import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { signIn } from './support/auth'

test('opens a cold Discover chart with its titles and artwork [spec: music/charts-from-snapshot]', async ({ page }) => {
  const upstream: string[] = []
  const cover = 'https://covers.e2e.test/radiohead.jpg'
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/v1/providers') {
      response.end(JSON.stringify({ providers: [{ id: 'deezer', name: 'Deezer', basePath: '/v1/deezer' }] }))
      return
    }
    if (request.url === '/v1/batch') {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk)
      const { requests } = JSON.parse(Buffer.concat(chunks).toString()) as { requests: { path: string }[] }
      upstream.push(...requests.map(({ path }) => path))
      response.end(
        JSON.stringify({
          responses: requests.map(({ path }) =>
            path.startsWith('/v1/deezer/chart/0/artists')
              ? { status: 200, body: { data: [{ id: 399, name: 'Radiohead', type: 'artist', picture_big: cover }] } }
              : { status: 429, body: null },
          ),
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
