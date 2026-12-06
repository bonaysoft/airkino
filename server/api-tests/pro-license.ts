import { env } from 'cloudflare:test'
import type { CloudRegistration } from '@shared/settings'

/**
 * Stores a synced Pro license, so a test that exercises what Community limits (several
 * storages, nodes or channels, weekly quotas, machine translation) runs on Pro (ADR 0010).
 */
export async function seedProLicense(): Promise<void> {
  const now = Date.now()
  const registration: CloudRegistration = {
    instanceId: 'ins_test',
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
