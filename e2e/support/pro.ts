import { expect, type Page } from '@playwright/test'
import { startFakeCharterServer } from '../../scripts/fake-charter/server'

/**
 * Makes the shared e2e instance Pro, as an administrator would: Charter's test double issues a
 * license code and the instance activates it (ADR 0010). Specs run one after another on one
 * instance, each adding its own storage and node, which Community allows only once.
 */
export async function ensurePro(page: Page) {
  const edition = (await (await page.request.get('/api/edition')).json()) as { edition: string }
  if (edition.edition === 'pro') return
  const fake = await startFakeCharterServer(Number(process.env.E2E_CHARTER_PORT))
  try {
    const licenseCode = fake.charter.issueLicenseCode({ edition: 'pro', entitlements: ['pro'] })
    const activated = await page.request.post('/api/license/activations', { data: { licenseCode } })
    expect(activated.status(), await activated.text()).toBe(200)
  } finally {
    await fake.close()
  }
}
