import { expect, test } from './support/test'

const LIST_ID = '8203912'

test('a list updates after its first sync and Sync now without a reload [spec: imports/list-sync-refresh]', async ({
  page,
  stack,
}) => {
  const first = Promise.withResolvers<string>()
  const second = Promise.withResolvers<string>()
  let result = first.promise
  const release = stack.outside.lend((request, response) => {
    const path = new URL(request.url ?? '/', stack.outsideOrigin).pathname
    const json = (body: unknown) => {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    if (path === '/api/mirrors/providers') {
      json({ items: [{ id: 'tmdb', name: 'TMDB', basePath: '/api/mirrors/tmdb' }] })
    } else if (path === `/api/mirrors/tmdb/list/${LIST_ID}`) {
      void result.then((name) => json({ name, items: [], total_pages: 1 }))
    } else {
      response.writeHead(404).end()
    }
  })

  try {
    await page.goto('/settings#imports')
    await page.getByRole('button', { name: 'Add list' }).click()
    const add = page.getByRole('dialog', { name: 'Add a list' })
    await add.getByLabel('List link').fill(`https://www.themoviedb.org/list/${LIST_ID}`)
    await add.getByRole('button', { name: 'Add list' }).click()
    await expect(page.getByText(/Reading the list…/)).toBeVisible()
    first.resolve('Weekend films')
    await expect(page.getByText('TMDB · Weekend films', { exact: true })).toBeVisible()

    result = second.promise
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Weekend films' })
    await settings.getByRole('button', { name: 'Sync now' }).click()
    await expect(page.getByText('Sync queued', { exact: false })).toBeVisible()
    await page.keyboard.press('Escape')
    second.resolve('Holiday films')
    await expect(page.getByText('TMDB · Holiday films', { exact: true })).toBeVisible()
  } finally {
    first.resolve('Weekend films')
    second.resolve('Holiday films')
    await release()
  }
})
