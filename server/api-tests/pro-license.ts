import { env } from 'cloudflare:test'
import type { CloudRegistration } from '@shared/settings'

export async function seedProLicense(): Promise<void> {
  const now = Date.now()
  const registration: CloudRegistration = {
    instanceId: 'ins_test',
    rules: null,
    license: { id: 'lic_test_pro', edition: 'pro', status: 'active', entitlements: ['pro'], limits: {} },
    account: null,
    services: [],
    links: null,
    hostedRefusal: null,
    syncedAt: now,
  }
  await env.DB.prepare(
    `INSERT OR IGNORE INTO site_settings (key, value, created_at, updated_at) VALUES ('cloud_registration', ?, ?, ?)`,
  )
    .bind(JSON.stringify(registration), now, now)
    .run()
}
