import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { worker } from '@/test/msw-browser'
import { renderRoutes } from '@/test/render-routes'

const signedOut = { user: null, setupRequired: false, passwordReset: 'administrator' }

test('the sign-in page switches language with a real click on the switch [spec: languages/signed-out-pages]', async () => {
  renderRoutes(worker, '/login', { session: signedOut })
  await expect.element(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()

  await page.getByText('中文', { exact: true }).click()

  await expect.element(page.getByRole('heading', { name: '登录' })).toBeVisible()
  await expect.poll(() => window.localStorage.getItem('language')).toBe('zh-CN')
})
