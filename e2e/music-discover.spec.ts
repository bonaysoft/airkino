import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { signIn } from './support/auth'

test('shows a preparing rail and grid when a cold chart has to wait [spec: music/charts-from-snapshot]', async ({
  page,
}) => {
  let markStarted!: () => void
  let releaseBatch!: () => void
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const release = new Promise<void>((resolve) => {
    releaseBatch = resolve
  })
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
      if (requests.some(({ path }) => path.startsWith('/v1/deezer/chart/152/albums'))) {
        markStarted()
        await release
      }
      response.end(JSON.stringify({ responses: requests.map(() => ({ status: 200, body: { data: [] } })) }))
      return
    }
    response.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(Number(process.env.E2E_OUTSIDE_PORT), '127.0.0.1', resolve))
  let first: ReturnType<typeof page.request.get> | undefined
  try {
    await signIn(page)
    first = page.request.get('/api/charts/albums-top/entries?genre=152&pageSize=20')
    await started
    expect(await (await first).json()).toMatchObject({ items: [], pending: true })
    await page.goto('/music/discover?kind=artists')
    await expect(page.getByRole('status').filter({ hasText: 'Preparing chart…' }).first()).toBeVisible()
    await page.goto('/music/discover?kind=artists&chart=top')
    await expect(page.getByText('Preparing chart…', { exact: true })).toBeVisible()
  } finally {
    releaseBatch()
    try {
      if (first) expect((await first).status()).toBe(200)
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
})
