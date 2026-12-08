import { expect, test } from './support/test'

test('the language picked on a signed-out page is in use again after a reload [spec: languages/signed-out-choice-kept-on-reload]', async ({
  page,
}) => {
  await page.context().clearCookies()
  await page.addInitScript(() => {
    if (!window.localStorage.getItem('language')) window.localStorage.setItem('language', 'en-US')
  })
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()

  await page.getByText('中文', { exact: true }).click()
  await expect(page.getByLabel('密码', { exact: true })).toBeVisible()

  await page.reload()

  await expect(page.getByLabel('密码', { exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
})
