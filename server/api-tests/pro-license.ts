import { env } from 'cloudflare:test'

/**
 * Stores a synced Pro license, so a test that exercises what Community limits (several
 * storages, nodes or channels, weekly quotas, machine translation) runs on Pro (ADR 0010).
 */
export async function seedProLicense(): Promise<void> {
  const now = Date.now()
  const license = {
    id: 'lic_test_pro',
    edition: 'pro',
    status: 'active',
    entitlements: ['pro'],
    limits: {},
    services: [],
  }
  await env.DB.prepare(
    `INSERT OR IGNORE INTO instance_registrations (id, key_thumbprint, private_key_encrypted, instance_id, license_json, synced_at, created_at, updated_at)
     VALUES ('00000000-0000-7000-8000-00000000pro0', 'test-thumbprint', 'unused', 'ins_test', ?, ?, ?, ?)`,
  )
    .bind(JSON.stringify(license), now, now, now)
    .run()
}
