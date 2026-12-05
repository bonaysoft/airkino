import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { signIn } from './support/auth'

test('shows a preparing rail and grid when a cold chart has to wait [spec: music/charts-from-snapshot]', async ({
  page,
}) => {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/v1/providers') {
      response.end(JSON.stringify({ providers: [{ id: 'deezer', name: 'Deezer', basePath: '/v1/deezer' }] }))
    } else {
      response.writeHead(429, { 'Retry-After': '60' })
      response.end('{}')
    }
  })
  await new Promise<void>((resolve) => server.listen(Number(process.env.E2E_OUTSIDE_PORT), '127.0.0.1', resolve))
  try {
    await signIn(page)
    await page.goto('/music/discover?kind=artists')
    await expect(page.getByRole('status').filter({ hasText: 'Preparing chart…' }).first()).toBeVisible()
    await page.goto('/music/discover?kind=artists&chart=top')
    await expect(page.getByText('Preparing chart…', { exact: true })).toBeVisible()
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
