import { expect, test } from '@playwright/test'
import { signIn } from './support/auth'

test('an administrator runs a task and sees its result [spec: admin/background-tasks]', async ({ page }) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Background tasks' }).click()
  await expect(page.getByRole('heading', { name: 'Background tasks' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'System operations' })).toBeVisible()
  const repairs = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: 'Repair the library index' }) })
  await expect(repairs.getByText(/resumes interrupted storage scans/)).toBeVisible()
  const cleanup = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: 'Clean up expired data' }) })
  await expect(cleanup.getByText('Automatic only')).toBeVisible()
  await expect(cleanup.getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Fill in book files' })).toHaveCount(0)

  const task = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Check service health' }) })
  await expect(task.getByText('Never run')).toBeVisible()
  await expect(task.getByText('Every 30 min', { exact: false })).toBeVisible()
  await task.getByRole('button', { name: 'Run now: Check service health' }).click()

  const status = task.getByText('Succeeded', { exact: true }).first()
  await expect(status).toBeVisible({ timeout: 15_000 })
  await expect(task.getByText('Manual', { exact: false }).first()).toBeVisible()
  await page.reload()
  await expect(status).toBeVisible()

  // Each run is kept, so a second run joins the first in the task's recent runs.
  await task.getByRole('button', { name: 'Run now: Check service health' }).click()
  await expect(task.getByRole('button', { name: 'Run now: Check service health' })).toBeEnabled({ timeout: 15_000 })
  await task.getByText('Recent runs').click()
  await expect(task.getByRole('list', { name: 'Recent runs' }).getByRole('listitem')).toHaveCount(2)
})
