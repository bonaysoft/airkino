import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const FIRST_MUSIC_SOURCE_MIGRATION = '20261204183658_drop_music_connector_caches.sql'
const NEXT_MUSIC_MIGRATION = '20261204205754_music_connectors_link_profiles.sql'

it('moves music to sources on production-shaped data, dropping only the availability cache and live download keys [spec: music/source-availability]', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === FIRST_MUSIC_SOURCE_MIGRATION)
  expect(first).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, first))

  const past = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const future = new Date(Date.now() + 23 * 60 * 60 * 1000).toISOString()
  const key = (id: string, expiresAt: string, revokedAt: string | null = null) =>
    db
      .prepare(
        `INSERT INTO music_download_keys (id, key_hash, user_id, connector_id, track_id, downloader_id, quality, expires_at, revoked_at, created_at) VALUES (?, ?, 'member', 'connector-member', 'track-1', 'downloader-1', 'exhigh', ?, ?, '2026-12-03T00:00:00.000Z')`,
      )
      .bind(id, `hash-${id}`, expiresAt, revokedAt)
  await db.batch([
    db.prepare(
      `INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES ('member', 'Member', 'member@airkino.test', 'user', 1, 1)`,
    ),
    db.prepare(
      `INSERT INTO connectors (id, user_id, kind, external_account_id, display_name, credentials_encrypted, status, enabled, created_at, updated_at) VALUES ('connector-member', 'member', 'netease', '42', 'Member', 'v1.sealed-member-cookies', 'connected', 1, '2026-11-01', '2026-11-01')`,
    ),
    db.prepare(
      `INSERT INTO downloaders (id, kind, endpoint, created_at, updated_at) VALUES ('downloader-1', 'airkino_agent', 'https://node.test', '2026-11-01', '2026-11-01')`,
    ),
    db.prepare(
      `INSERT INTO music_tracks (id, provider, external_id, media_key, title, created_at, updated_at) VALUES ('track-1', 'netease', '1', 'netease:track:1', 'Track', '2026-11-01', '2026-11-01')`,
    ),
    db.prepare(
      `INSERT INTO music_track_availability (user_id, connector_id, track_id, status, provider_details_json, checked_at, updated_at) VALUES ('member', 'connector-member', 'track-1', 'available', '{}', '2026-12-04T00:00:00.000Z', '2026-12-04T00:00:00.000Z')`,
    ),
    key('key-expired', past),
    key('key-live', future),
    key('key-revoked', future, past),
    db.prepare(
      `INSERT INTO connector_login_attempts (id, user_id, kind, method, status, expires_at, created_at, updated_at) VALUES ('attempt-1', 'member', 'netease', 'qr', 'connected', '2026-12-01', '2026-12-01', '2026-12-01')`,
    ),
  ])

  // Up to the next change of the same rows, when members link profiles instead (ADR 0018).
  const next = migrations.findIndex((migration) => migration.name === NEXT_MUSIC_MIGRATION)
  expect(next).toBeGreaterThan(first)
  await applyD1Migrations(db, migrations.slice(0, next))

  const all = async (sql: string) => (await db.prepare(sql).all<Record<string, unknown>>()).results
  // Members' sign-ins stay: they still sync playlists.
  expect(await all('SELECT id, credentials_encrypted, status FROM connectors')).toEqual([
    { id: 'connector-member', credentials_encrypted: 'v1.sealed-member-cookies', status: 'connected' },
  ])
  // The six-hour availability cache is checked again by the music sources.
  expect(await all('SELECT * FROM music_track_availability')).toEqual([])
  // A key that still worked fetched through a member's sign-in; it is gone. Spent keys stay, with no source.
  expect(await all('SELECT id, music_source_id FROM music_download_keys ORDER BY id')).toEqual([
    { id: 'key-expired', music_source_id: null },
    { id: 'key-revoked', music_source_id: null },
  ])
  expect(await all('SELECT id, purpose FROM connector_login_attempts')).toEqual([
    { id: 'attempt-1', purpose: 'connector' },
  ])
  const columns = async (table: string) =>
    (await all(`SELECT name FROM pragma_table_info('${table}')`)).map((row) => row.name)
  expect(await columns('music_track_availability')).not.toContain('user_id')
  expect(await columns('music_track_availability')).not.toContain('connector_id')
  expect(await columns('music_download_keys')).not.toContain('connector_id')
  expect(await all('SELECT * FROM music_sources')).toEqual([])

  // One live source per service; a removed one leaves room for the next.
  const source = (id: string, deletedAt: number | null) =>
    db
      .prepare(
        `INSERT INTO music_sources (id, platform, external_account_id, credentials_encrypted, created_at, updated_at, deleted_at) VALUES (?, 'netease', '7', 'v1.sealed', 1, 1, ?)`,
      )
      .bind(id, deletedAt)
  await source('source-old', 1).run()
  await source('source-1', null).run()
  await expect(source('source-2', null).run()).rejects.toThrow(/UNIQUE/)
  await expect(
    db
      .prepare(
        `INSERT INTO music_sources (id, platform, external_account_id, credentials_encrypted, status, created_at, updated_at) VALUES ('source-bad', 'qq', '7', 'v1.sealed', 'signed_out', 1, 1)`,
      )
      .run(),
  ).rejects.toThrow(/CHECK/)
})
