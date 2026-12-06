import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const MIGRATION = '20261206015643_drop_old_source_and_health_tables.sql'
const OLD_TABLES = ['media_sources', 'metadata_addons', 'subtitle_sources', 'notification_health']
const AT = '2026-12-01T00:00:00.000Z'
const AT_MS = Date.parse(AT)

it('moves the sources that hold no clear-text key into metadata_sources and drops the four old tables', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const index = migrations.findIndex((migration) => migration.name === MIGRATION)
  expect(index).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, index))

  const source = (id: string, kind: string, credentials: object, options: object) =>
    db
      .prepare(
        `INSERT INTO media_sources (id, description, kind, credentials_json, options_json, enabled, created_at, updated_at)
         VALUES (?, 'Mine', ?, ?, ?, 1, ?, ?)`,
      )
      .bind(id, kind, JSON.stringify(credentials), JSON.stringify(options), AT, AT)
  await db.batch([
    source('proxied', 'musicbrainz', {}, { connection: 'proxy', language: 'zh-CN' }),
    source('keyed', 'tmdb', { apiKey: 'clear-text-tmdb-key' }, { connection: 'direct' }),
    db
      .prepare("INSERT INTO metadata_addons (id, enabled, api_key, updated_at) VALUES ('bangumi', 1, NULL, ?)")
      .bind(AT),
    db
      .prepare("INSERT INTO metadata_addons (id, enabled, api_key, updated_at) VALUES ('omdb', 1, 'clear-text-key', ?)")
      .bind(AT),
    db
      .prepare(
        `INSERT INTO subtitle_sources (id, enabled, credentials_encrypted, username, status, message, reset_at, updated_at)
         VALUES ('opensubtitles', 1, 'v1.sealed', 'me', 'quota', 'out of downloads', '2026-12-02T00:00:00.000Z', ?)`,
      )
      .bind(AT),
    db.prepare(
      "INSERT INTO notification_health (subject, failures, alerted, updated_at) VALUES ('indexer:1', 2, 0, 0)",
    ),
  ])

  await applyD1Migrations(db, migrations.slice(index))

  const rows = await db
    .prepare(
      `SELECT provider, role, connection, credentials_encrypted, options, is_enabled, health_status, health_message,
              health_retry_at, created_at
       FROM metadata_sources ORDER BY provider`,
    )
    .all()
  expect(rows.results).toEqual([
    {
      provider: 'bangumi',
      role: 'addon',
      connection: null,
      credentials_encrypted: null,
      options: '{}',
      is_enabled: 1,
      health_status: 'unknown',
      health_message: null,
      health_retry_at: null,
      created_at: AT_MS,
    },
    {
      provider: 'musicbrainz',
      role: 'primary',
      connection: 'proxy',
      credentials_encrypted: null,
      options: '{"language":"zh-CN"}',
      is_enabled: 1,
      health_status: 'unknown',
      health_message: null,
      health_retry_at: null,
      created_at: AT_MS,
    },
    {
      provider: 'opensubtitles',
      role: 'subtitles',
      connection: null,
      credentials_encrypted: 'v1.sealed',
      options: '{"username":"me"}',
      is_enabled: 1,
      health_status: 'quota',
      health_message: 'out of downloads',
      health_retry_at: Date.parse('2026-12-02T00:00:00.000Z'),
      created_at: AT_MS,
    },
  ])
  const ids = await db.prepare("SELECT id FROM metadata_sources WHERE role <> 'primary'").all<{ id: string }>()
  for (const { id } of ids.results)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)

  const tables = await db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${OLD_TABLES.map(() => '?').join(', ')})`,
    )
    .bind(...OLD_TABLES)
    .all()
  expect(tables.results).toEqual([])
  for (const table of ['downloaders', 'indexers', 'storages']) {
    const columns = await db
      .prepare(
        `SELECT name FROM pragma_table_info('${table}') WHERE name IN ('failed_check_count', 'is_failure_alerted')`,
      )
      .all()
    expect(columns.results).toHaveLength(2)
  }
})
