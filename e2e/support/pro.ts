import { expect, type Page } from '@playwright/test'
import { startFakeCharterServer } from '../../scripts/fake-charter/server'

/**
 * Makes the shared e2e instance Pro, as buying Pro on Charter does: the instance syncs, Charter's
 * test double grants its instance a Pro license, and the next sync brings it in (ADR 0011). Specs
 * run one after another on one instance, each adding its own storage and node, which Community
 * allows only once.
 */
export async function ensurePro(page: Page) {
  const edition = (await (await page.request.get('/api/edition')).json()) as { edition: string }
  if (edition.edition === 'pro') return
  const fake = await startFakeCharterServer(Number(process.env.E2E_CHARTER_PORT))
  try {
    const registered = await page.request.post('/api/license/syncs')
    expect(registered.status(), await registered.text()).toBe(200)
    const { instanceId } = (await registered.json()) as { instanceId: string }
    fake.charter.grant(instanceId, ['pro'])
    const synced = await page.request.post('/api/license/syncs')
    expect(synced.status(), await synced.text()).toBe(200)
    expect(await synced.json()).toMatchObject({ license: { entitlements: ['pro'] } })
  } finally {
    await fake.close()
  }
}
