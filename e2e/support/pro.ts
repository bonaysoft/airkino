import { expect, type Page } from '@playwright/test'
import { fakeCloudListeners } from '../../scripts/fake-cloud/server'
import type { HeldPort } from './held-port'

export async function ensurePro(page: Page, cloud: HeldPort) {
  const edition = (await (await page.request.get('/api/edition')).json()) as { edition: string }
  if (edition.edition === 'pro') return
  const fake = fakeCloudListeners(`http://localhost:${cloud.port}`)
  const release = cloud.lend(fake.request, fake.upgrade)
  try {
    const registered = await page.request.post('/api/license/syncs')
    expect(registered.status(), await registered.text()).toBe(201)
    const { instanceId } = ((await registered.json()) as { license: { instanceId: string } }).license
    fake.cloud.grant(instanceId, ['pro'])
    const synced = await page.request.post('/api/license/syncs')
    expect(synced.status(), await synced.text()).toBe(201)
    expect(await synced.json()).toMatchObject({ license: { license: { entitlements: ['pro'] } } })
  } finally {
    fake.close()
    await release()
  }
}
