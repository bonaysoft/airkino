import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { startFakeCharterServer } from '../scripts/fake-charter/server'
import { signIn, startAgent } from './support/stream-fixtures'

// The real chain: the Airkino Worker with local D1 and the real node built from
// downloader/. Stood in for: Charter, served by its test double on the port
// scripts/run-e2e.mjs configured as CHARTER_ORIGIN. The administrator approves the
// claim's code on Charter through the double, and the node is started with the
// join code the instance handed Charter, as Charter's own node would join.

test.describe.configure({ timeout: 3 * 60_000 })

test('an administrator connects a cloud account, hosted download arrives on the free allowance, its node joins, and leaving the account disables it [spec: hosted/connect-account, hosted/provision-from-services, hosted/service-removed]', async ({
  page,
}) => {
  const fake = await startFakeCharterServer(Number(process.env.E2E_CHARTER_PORT))
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-hosted-e2e-'))
  let node: ChildProcess | null = null
  const nodeLog: string[] = []
  try {
    await signIn(page)
    await page.goto('/admin/downloaders')
    const main = page.getByRole('main')
    const hosted = main.locator('section', { has: page.getByRole('heading', { name: 'Hosted download', level: 2 }) })
    const cloudStatus = async () =>
      (
        (await (await page.request.get('/api/downloaders')).json()).items as Array<{
          kind: string
          node: unknown
          healthStatus: string
        }>
      ).find((item) => item.kind === 'airkino_cloud') ?? null

    // Without a cloud account there is no hosted download; the offer leads to connecting one.
    await expect(hosted.getByText(/Rather not run a machine/u)).toBeVisible()
    expect(await cloudStatus()).toBeNull()
    await hosted.getByRole('link', { name: 'Connect cloud account' }).click()
    await expect(page).toHaveURL(/\/admin\/license$/u)

    // Connecting registers the instance and shows the code to approve on Charter.
    await main.getByRole('button', { name: 'Connect cloud account' }).click()
    const code = main.getByRole('status', { name: /approve this code/u })
    await expect(code).toHaveText(/^[A-Z]{4}-[A-Z]{4}$/u)
    const [instance] = [...fake.charter.instances.values()]
    expect(instance).toMatchObject({ productLine: 'airkino', instanceUrl: new URL(page.url()).origin })
    await page.screenshot({ path: test.info().outputPath('connect-code.png') })

    // Approved on Charter: the page syncs until it names the account, and that sync provisions hosted download.
    fake.charter.approveClaim((await code.textContent()) as string, { id: 'acc_e2e', name: 'E2E household' })
    await expect(main.getByRole('heading', { name: 'E2E household' })).toBeVisible({ timeout: 20_000 })
    await expect(main.getByRole('link', { name: 'Manage account' })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('connected.png') })
    await expect.poll(() => fake.charter.attachmentRequests.length).toBeGreaterThan(0)
    const [attachment] = fake.charter.attachmentRequests
    expect(attachment?.joinCode).toMatch(/^akj_[A-Za-z0-9_-]{43}$/u)
    expect(attachment?.joinUrl).toBe(`${attachment?.instanceUrl}/api/downloaders/joins`)

    // The node joins with the code the instance gave Charter, and connects.
    node = startAgent(workDir, `${attachment?.instanceUrl}#${attachment?.joinCode}`, nodeLog)
    await expect.poll(async () => (await cloudStatus())?.healthStatus, { timeout: 60_000 }).toBe('online')
    await page.goto('/admin/downloaders')
    await expect(hosted.getByText('Online')).toBeVisible()
    await expect(hosted.getByText(/E2E household · 107 GB a month · 2 tasks at once/u)).toBeVisible()
    await expect(hosted.getByText(/managed through your cloud account/u)).toBeVisible()
    // Only the sync changes it: no edit or remove.
    await expect(hosted.getByRole('button', { name: /Edit|Remove node/u })).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('hosted-downloader.png') })

    // The instance is released on Charter; the next sync disables the downloader and the node is refused.
    fake.charter.release(instance?.instanceId as string)
    await hosted.getByRole('button', { name: 'Refresh' }).click()
    await expect(hosted.getByText('Disabled', { exact: true })).toBeVisible()
    await expect(hosted.getByText(/no longer provides hosted download/u)).toBeVisible()
    expect((await cloudStatus())?.node).toBeNull()
    // Its session is revoked, and it cannot connect again.
    // (The refused reconnect itself is proved by the api test; the dev server drops refused upgrades.)
    await expect.poll(() => nodeLog.join(''), { timeout: 60_000 }).toContain('Session revoked')
    await page.screenshot({ path: test.info().outputPath('hosted-downloader-disabled.png') })

    await page.goto('/admin/license')
    await expect(main.getByRole('heading', { name: 'No cloud account connected' })).toBeVisible()
  } catch (error) {
    if (nodeLog.length) console.error(`--- node log ---\n${nodeLog.join('')}`)
    throw error
  } finally {
    node?.kill('SIGKILL')
    await fake.close()
    rmSync(workDir, { recursive: true, force: true })
  }
})
