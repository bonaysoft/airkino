import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const SETTINGS_MIGRATION = '20261206005722_site_and_user_settings.sql'
const INSTANCE_SECRET = 'a'.repeat(64)
const OLD_TABLES = [
  'instance_settings',
  'fulfilment_rules',
  'metadata_preferences',
  'subtitle_preferences',
  'notification_routes',
  'instance_registrations',
  'request_policies',
  'member_metadata_preferences',
  'player_preferences',
  'stremio_tokens',
]

it('moves settings into site_settings and user_settings, keeping the instance secret, Stremio tokens and Jellyfin sessions', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const index = migrations.findIndex((migration) => migration.name === SETTINGS_MIGRATION)
  expect(index).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, index))

  const now = Date.now()
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, name, email, email_verified, role, created_at, updated_at)
         VALUES ('member', 'Mama', 'mama@airkino.test', 1, 'user', ?, ?)`,
      )
      .bind(now, now),
    db
      .prepare("INSERT INTO instance_settings (key, value, updated_at) VALUES ('secret', ?, ?)")
      .bind(INSTANCE_SECRET, now),
    db
      .prepare("INSERT INTO instance_settings (key, value, updated_at) VALUES ('music_auto_tagging', 'true', ?)")
      .bind(now),
    db
      .prepare(
        `INSERT INTO app_passwords (id, user_id, name, secret_hash, created_at, updated_at)
         VALUES ('password-1', 'member', 'Apple TV', 'jellyfin-hash', ?, ?)`,
      )
      .bind(now, now),
    db
      .prepare(
        `INSERT INTO app_password_sessions (id, app_password_id, token_hash, client_json, created_at, updated_at)
         VALUES ('session-1', 'password-1', 'session-hash', '{}', ?, ?)`,
      )
      .bind(now, now),
    db
      .prepare(
        "INSERT INTO stremio_tokens (user_id, token_id, token_hash, created_at) VALUES ('member', 'token-1', 'stremio-hash', ?)",
      )
      .bind(now),
  ])

  await applyD1Migrations(db, migrations.slice(index))

  // The instance secret is the one setting carried over: every sealed credential depends on it.
  const settings = await db.prepare('SELECT key, value, value_encrypted FROM site_settings').all()
  expect(settings.results).toEqual([
    { key: 'instance_secret', value: JSON.stringify(INSTANCE_SECRET), value_encrypted: null },
  ])
  expect(await db.prepare('SELECT COUNT(*) AS n FROM user_settings').first()).toEqual({ n: 0 })

  // The Stremio token is an app password of its own kind, under the id its link is derived from.
  const passwords = await db.prepare('SELECT id, user_id, kind, secret_hash FROM app_passwords ORDER BY kind').all()
  expect(passwords.results).toEqual([
    { id: 'password-1', user_id: 'member', kind: 'jellyfin', secret_hash: 'jellyfin-hash' },
    { id: 'token-1', user_id: 'member', kind: 'stremio', secret_hash: 'stremio-hash' },
  ])
  // Rebuilding app_passwords for its kind check signed no Jellyfin client out.
  expect(await db.prepare('SELECT id, app_password_id FROM app_password_sessions').all()).toMatchObject({
    results: [{ id: 'session-1', app_password_id: 'password-1' }],
  })

  // Only the kinds the code knows can be stored, and a member has one live Stremio token.
  await expect(
    db
      .prepare(
        `INSERT INTO app_passwords (id, user_id, kind, name, secret_hash, created_at, updated_at)
         VALUES ('other', 'member', 'plex', 'Plex', 'plex-hash', 0, 0)`,
      )
      .run(),
  ).rejects.toThrow()
  await expect(
    db
      .prepare(
        `INSERT INTO app_passwords (id, user_id, kind, name, secret_hash, created_at, updated_at)
         VALUES ('token-2', 'member', 'stremio', 'Stremio', 'stremio-hash-2', 0, 0)`,
      )
      .run(),
  ).rejects.toThrow()
  await expect(
    db.prepare("INSERT INTO site_settings (key, value, created_at, updated_at) VALUES ('unknown', '1', 0, 0)").run(),
  ).rejects.toThrow()

  const tables = await db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${OLD_TABLES.map(() => '?').join(', ')})`,
    )
    .bind(...OLD_TABLES)
    .all()
  expect(tables.results).toEqual([])
  const columns = await db
    .prepare("SELECT name FROM pragma_table_info('users') WHERE name = 'interface_language'")
    .all()
  expect(columns.results).toEqual([])
})
