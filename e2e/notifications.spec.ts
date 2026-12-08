import { expect, test } from './support/test'

test('A wide table scrolls inside its card and the page stays the width of a phone [spec: notifications/matrix-fits-a-phone]', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/admin/notifications')
  const matrix = page.getByRole('table')
  await expect(matrix).toBeVisible()

  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    screen: window.innerWidth,
  }))
  expect(widths.page, 'the page must not scroll sideways').toBeLessThanOrEqual(widths.screen)

  const card = await matrix.evaluate((table) => {
    const scroller = table.parentElement
    return scroller ? { client: scroller.clientWidth, scroll: scroller.scrollWidth } : null
  })
  expect(card, 'the matrix sits in a scrolling card').not.toBeNull()
  expect(card?.scroll, 'the matrix still scrolls inside its card').toBeGreaterThan(card?.client ?? 0)
})
