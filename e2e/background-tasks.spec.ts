import { expect, test } from '@playwright/test'
import { signIn } from './support/auth'

test('an administrator runs a task and sees its result [spec: admin/background-tasks]', async ({ page }) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Background tasks' }).click()
  await expect(page.getByRole('heading', { name: 'Background tasks' })).toBeVisible()

  const task = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Check indexers' }) })
  await expect(task.getByText('Never run')).toBeVisible()
  await expect(task.getByText('Every 30 min', { exact: false })).toBeVisible()
  await task.getByRole('button', { name: 'Run now: Check indexers' }).click()

  await expect(task.getByText('Succeeded')).toBeVisible({ timeout: 15_000 })
  await expect(task.getByText('Manual', { exact: false })).toBeVisible()
  await page.reload()
  await expect(task.getByText('Succeeded')).toBeVisible()
})
