import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { startFakeCharterServer } from '../scripts/fake-charter/server'
import { signIn, startAgent } from './support/stream-fixtures'

// The real chain: the Airkino Worker with local D1 and the real node built from
// downloader/. Stood in for: Charter, served by its test double on the port
// scripts/run-e2e.mjs configured as CHARTER_URL. The node is started with the
// join code the instance handed Charter, as Charter's own node would join.

test.describe.configure({ timeout: 3 * 60_000 })

test('a licensed instance gets the hosted downloader, its node joins, and losing the license disables it [spec: hosted/provision-from-license, hosted/entitlement-removed]', async ({
  page,
}) => {
  const fake = await startFakeCharterServer(Number(process.env.E2E_CHARTER_PORT))
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-hosted-e2e-'))
  let node: ChildProcess | null = null
  const nodeLog: string[] = []
  try {
    await signIn(page)
    await page.goto('/admin/downloaders')
    const license = page.getByRole('main').locator('[data-slot="card"]', { hasText: 'License' })

    // The first sync registers the instance anonymously: no license, no hosted downloader.
    await license.getByRole('button', { name: 'Refresh' }).click()
    await expect(license.getByText('No license')).toBeVisible()
    await expect(license.getByText(/^Synced /u)).toBeVisible()
    const [instance] = [...fake.charter.instances.values()]
    expect(instance).toMatchObject({ productLine: 'airkino', instanceUrl: new URL(page.url()).origin })
    const hostedCard = page
      .getByRole('main')
      .locator('[data-slot="card"]')
      .filter({ has: page.locator('[data-slot="card-title"]', { hasText: /^Hosted download$/u }) })
    await expect(hostedCard).toHaveCount(0)

    // Charter grants hosted download; the next sync provisions the downloader and asks for a node.
    fake.charter.grant(instance?.instanceId as string)
    await license.getByRole('button', { name: 'Refresh' }).click()
    await expect(license.getByText('plus')).toBeVisible()
    await expect(hostedCard).toBeVisible()
    const [attachment] = fake.charter.attachmentRequests
    expect(attachment?.joinCode).toMatch(/^akj_[A-Za-z0-9_-]{43}$/u)
    expect(attachment?.joinUrl).toBe(`${attachment?.instanceUrl}/api/downloaders/joins`)

    // The node joins with the code the instance gave Charter, and connects.
    node = startAgent(workDir, `${attachment?.instanceUrl}#${attachment?.joinCode}`, nodeLog)
    await expect
      .poll(
        async () => {
          const items = (await (await page.request.get('/api/downloaders')).json()).items as Array<{
            kind: string
            node: unknown
          }>
          return items.find((item) => item.kind === 'airkino_cloud')?.node ?? null
        },
        { timeout: 60_000 },
      )
      .not.toBeNull()
    await page.reload()
    await expect(hostedCard.getByText(/^Node: /u)).toBeVisible()
    await hostedCard.getByRole('button', { name: 'Check connection' }).click()
    await expect(hostedCard.getByText('Healthy')).toBeVisible({ timeout: 30_000 })
    await hostedCard.click()
    const sheet = page.getByRole('dialog', { name: 'Hosted download' })
    await expect(sheet.getByText(/managed by your license/u)).toBeVisible()
    await expect(sheet.getByRole('region', { name: 'Joined node' })).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Save' })).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'Delete downloader' })).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('hosted-downloader.png') })
    await page.keyboard.press('Escape')

    // Charter stops granting it; the next sync disables the downloader and the node is refused.
    fake.charter.revoke(instance?.instanceId as string)
    await license.getByRole('button', { name: 'Refresh' }).click()
    await expect(license.getByText('No license')).toBeVisible()
    await expect(hostedCard.getByText('Disabled')).toBeVisible()
    await expect(hostedCard.getByText('No node joined')).toBeVisible()
    // Its session is revoked, and it cannot connect again: the downloader never reports it online.
    // (The refused reconnect itself is proved by the api test; the dev server drops refused upgrades.)
    await expect.poll(() => nodeLog.join(''), { timeout: 60_000 }).toContain('Session revoked')
    await hostedCard.getByRole('button', { name: 'Check connection' }).click()
    await expect(hostedCard.getByText('Unhealthy')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('hosted-downloader-disabled.png') })
  } catch (error) {
    if (nodeLog.length) console.error(`--- node log ---\n${nodeLog.join('')}`)
    throw error
  } finally {
    node?.kill('SIGKILL')
    await fake.close()
    rmSync(workDir, { recursive: true, force: true })
  }
})
