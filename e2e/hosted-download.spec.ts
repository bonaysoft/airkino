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
    const hosted = page
      .getByRole('main')
      .locator('section', { has: page.getByRole('heading', { name: 'Hosted download', level: 2 }) })
    const cloudStatus = async () =>
      (
        (await (await page.request.get('/api/downloaders')).json()).items as Array<{
          kind: string
          node: unknown
          healthStatus: string
        }>
      ).find((item) => item.kind === 'airkino_cloud') ?? null

    // The first sync registers the instance anonymously: no license, no hosted downloader.
    await hosted.getByRole('button', { name: 'Bought it? Refresh license' }).click()
    await expect.poll(() => fake.charter.instances.size).toBe(1)
    const [instance] = [...fake.charter.instances.values()]
    expect(instance).toMatchObject({ productLine: 'airkino', instanceUrl: new URL(page.url()).origin })
    await expect(hosted.getByText(/Rather not run a machine/u)).toBeVisible()
    expect(await cloudStatus()).toBeNull()

    // Charter grants hosted download; the next sync provisions the downloader and asks for a node.
    fake.charter.grant(instance?.instanceId as string)
    await hosted.getByRole('button', { name: 'Bought it? Refresh license' }).click()
    await expect(hosted.getByText(/plus license/u)).toBeVisible()
    const [attachment] = fake.charter.attachmentRequests
    expect(attachment?.joinCode).toMatch(/^akj_[A-Za-z0-9_-]{43}$/u)
    expect(attachment?.joinUrl).toBe(`${attachment?.instanceUrl}/api/downloaders/joins`)

    // The node joins with the code the instance gave Charter, and connects.
    node = startAgent(workDir, `${attachment?.instanceUrl}#${attachment?.joinCode}`, nodeLog)
    await expect.poll(async () => (await cloudStatus())?.healthStatus, { timeout: 60_000 }).toBe('online')
    await page.reload()
    await expect(hosted.getByText('Online')).toBeVisible()
    await expect(hosted.getByText(/managed by your license/u)).toBeVisible()
    // The license alone changes it: no edit or remove.
    await expect(hosted.getByRole('button', { name: /Edit|Remove node/u })).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('hosted-downloader.png') })

    // Charter stops granting it; the next sync disables the downloader and the node is refused.
    fake.charter.revoke(instance?.instanceId as string)
    await hosted.getByRole('button', { name: 'Refresh' }).click()
    await expect(hosted.getByText('Disabled', { exact: true })).toBeVisible()
    await expect(hosted.getByText(/no longer includes hosted download/u)).toBeVisible()
    expect((await cloudStatus())?.node).toBeNull()
    // Its session is revoked, and it cannot connect again.
    // (The refused reconnect itself is proved by the api test; the dev server drops refused upgrades.)
    await expect.poll(() => nodeLog.join(''), { timeout: 60_000 }).toContain('Session revoked')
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
