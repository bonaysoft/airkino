import { expect, test } from './support/test'

test('Home loads successfully with no Top rated row in an empty library [spec: collections/home-without-top-rated]', async ({
  page,
}) => {
  const collection = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/collections/smart-top-rated',
  )
  await page.goto('/')
  expect((await collection).status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Top rated', exact: true })).toHaveCount(0)
})
