import { expect, type Page } from '@playwright/test'
import { startFakeCloudServer } from '../../scripts/fake-cloud/server'

export async function ensurePro(page: Page, cloudPort: number) {
  const edition = (await (await page.request.get('/api/edition')).json()) as { edition: string }
  if (edition.edition === 'pro') return
  const fake = await startFakeCloudServer(cloudPort)
  try {
    const registered = await page.request.post('/api/license/syncs')
    expect(registered.status(), await registered.text()).toBe(200)
    const { instanceId } = (await registered.json()) as { instanceId: string }
    fake.cloud.grant(instanceId, ['pro'])
    const synced = await page.request.post('/api/license/syncs')
    expect(synced.status(), await synced.text()).toBe(200)
    expect(await synced.json()).toMatchObject({ license: { entitlements: ['pro'] } })
  } finally {
    await fake.close()
  }
}
