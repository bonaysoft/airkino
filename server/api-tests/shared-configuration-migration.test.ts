import { applyD1Migrations, env } from 'cloudflare:test'
import { createDb } from '@server/db/client'
import { createStoragesRepo } from '@server/modules/storage/repos/storages'
import { expect, it } from 'vitest'

const FIRST_SHARED_MIGRATION = '20261201024409_keep_earliest_default_storage.sql'
const AGENT_CREDENTIALS =
  '{"tokenHash":"agent-token-hash","tokenPrefix":"airkino_agt_abcdef","tokenIssuedAt":"2026-11-01"}'

it('keeps every per-user storage and downloader, their references, and the earliest default [spec: admin/ownership-migration]', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === FIRST_SHARED_MIGRATION)
  expect(first).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, first))

  const user = (id: string) =>
    db
      .prepare(
        `INSERT INTO users (id, name, role, disabled, issuer, subject, created_at, updated_at) VALUES (?, ?, 'user', 0, 'https://issuer.test', ?, 1, 1)`,
      )
      .bind(id, id, `subject-${id}`)
  const downloader = (id: string, userId: string, kind: string, credentials: string) =>
    db
      .prepare(
        `INSERT INTO downloaders (id, user_id, description, kind, endpoint, credentials_json, options_json, enabled, health_status, created_at, updated_at) VALUES (?, ?, ?, ?, 'https://downloader.test', ?, '{}', 1, 'online', '2026-11-01', '2026-11-01')`,
      )
      .bind(id, userId, `${userId} downloader`, kind, credentials)
  const storage = (id: string, userId: string, isDefault: boolean, createdAt: number) =>
    db
      .prepare(
        `INSERT INTO storages (id, user_id, name, kind, endpoint, bucket, credentials_encrypted, is_default, is_enabled, created_at, updated_at) VALUES (?, ?, ?, 's3', 'https://s3.test', 'media', 'v1.sealed', ?, 1, ?, ?)`,
      )
      .bind(id, userId, `${id} storage`, isDefault ? 1 : 0, createdAt, createdAt)

  await db.batch([
    user('user-a'),
    user('user-b'),
    downloader('downloader-a', 'user-a', 'airkino_agent', AGENT_CREDENTIALS),
    downloader('downloader-b', 'user-b', 'zpan', '{"apiKey":"zpan-key"}'),
    storage('storage-a-default', 'user-a', true, 2_000),
    storage('storage-a-extra', 'user-a', false, 1_000),
    storage('storage-b-default', 'user-b', true, 3_000),
    db.prepare(
      `INSERT INTO downloads (id, user_id, idempotency_key, request_hash, resource_ref, resource_kind, resource_key, downloader_id, storage_id, spec_json, status, created_at, updated_at) VALUES ('download-b', 'user-b', 'key', 'hash', 'torrent-ref:v1:b', 'release', 'tmdb:movie:550', 'downloader-a', 'storage-b-default', '{}', 'running', '2026-11-01', '2026-11-01')`,
    ),
    db.prepare(
      `INSERT INTO download_uploads (id, download_id, storage_id, object_key, file_name, total_bytes, part_size_bytes, part_count, provider_upload_id, status, expires_at, created_at, updated_at) VALUES ('upload-b', 'download-b', 'storage-b-default', 'airkino/a.mkv', 'a.mkv', 10, 10, 1, 'provider-upload', 'open', 9999999999999, 1, 1)`,
    ),
    db.prepare(
      `INSERT INTO connectors (id, user_id, kind, external_account_id, created_at, updated_at) VALUES ('connector-b', 'user-b', 'netease', 'account-b', '2026-11-01', '2026-11-01')`,
    ),
    db.prepare(
      `INSERT INTO music_tracks (id, provider, external_id, media_key, title, created_at, updated_at) VALUES ('track-b', 'netease', '1', 'netease:track:1', 'Track', '2026-11-01', '2026-11-01')`,
    ),
    db.prepare(
      `INSERT INTO music_download_keys (id, key_hash, user_id, connector_id, track_id, downloader_id, quality, expires_at, created_at) VALUES ('key-b', 'key-hash-b', 'user-b', 'connector-b', 'track-b', 'downloader-b', 'standard', '2026-12-01', '2026-11-01')`,
    ),
    db.prepare(
      `INSERT INTO media_subscriptions (id, user_id, subject_type, subject_key, downloader_id, created_at, updated_at) VALUES ('subscription-b', 'user-b', 'music_collection', 'collection-b', 'downloader-b', '2026-11-01', '2026-11-01')`,
    ),
    db.prepare(
      `INSERT INTO download_dispatch_records (id, user_id, resource_kind, resource_key, lane_key, downloader_id, created_at, updated_at) VALUES ('dispatch-b', 'user-b', 'music_track', 'netease:track:1', 'music:connector-b', 'downloader-b', '2026-11-01', '2026-11-01')`,
    ),
  ])

  // Later migrations remove downloaders of retired kinds such as downloader-b.
  const retired = migrations.findIndex(
    (migration) => migration.name === '20261201051322_remove_external_downloaders.sql',
  )
  await applyD1Migrations(db, migrations.slice(first, retired))

  const columns = async (table: string) =>
    (await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>()).results.map(
      (row) => row.name,
    )
  expect(await columns('downloaders')).not.toContain('user_id')
  expect(await columns('storages')).not.toContain('user_id')
  expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])

  const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>())
    .results
  expect(tables.map((row) => row.name).filter((name) => name.startsWith('__'))).toEqual([])

  // References from every user's rows still point at the shared rows; nothing cascaded or was nulled.
  const references = await db
    .prepare(
      `SELECT
        (SELECT downloader_id || '/' || storage_id FROM downloads WHERE id = 'download-b') AS download,
        (SELECT storage_id FROM download_uploads WHERE id = 'upload-b') AS upload,
        (SELECT downloader_id FROM music_download_keys WHERE id = 'key-b') AS musicKey,
        (SELECT downloader_id FROM media_subscriptions WHERE id = 'subscription-b') AS subscription,
        (SELECT downloader_id FROM download_dispatch_records WHERE id = 'dispatch-b') AS dispatch`,
    )
    .first()
  expect(references).toEqual({
    download: 'downloader-a/storage-b-default',
    upload: 'storage-b-default',
    musicKey: 'downloader-b',
    subscription: 'downloader-b',
    dispatch: 'downloader-b',
  })

  // Everything is usable as shared configuration through the production repositories,
  // which also read the node keys later migrations add, first to downloaders and then to
  // their own table (ADR 0014), carrying a joined node's key across.
  await applyD1Migrations(
    db,
    migrations.filter((migration) => migration.name === '20261201224658_add_downloader_node_join.sql'),
  )
  // The node columns 20261202093621_admin_overview_scan_match.sql adds beside its scan tables.
  await db.batch([
    db.prepare('ALTER TABLE downloaders ADD node_platform text'),
    db.prepare('ALTER TABLE downloaders ADD node_last_seen_at text'),
  ])
  await db
    .prepare(
      `UPDATE downloaders SET node_public_key_json = ?, node_key_thumbprint = 'thumb-a', node_name = 'nas',
         node_platform = 'linux/amd64', node_joined_at = '2026-11-02T00:00:00.000Z' WHERE id = 'downloader-a'`,
    )
    .bind(JSON.stringify({ kty: 'OKP', crv: 'Ed25519', x: 'key-a' }))
    .run()
  await applyD1Migrations(
    db,
    migrations.filter((migration) =>
      ['_downloader_nodes.sql', '_copy_downloader_node_keys.sql', '_drop_downloader_node_columns.sql'].some((suffix) =>
        migration.name.endsWith(suffix),
      ),
    ),
  )
  // downloaders and downloads change shape again later (ADR 0024), so this reads the rows the
  // migrations above left rather than going through today's repositories.
  const migratedDb = createDb({ DB: db } as never)
  const nodes = await db
    .prepare(
      'SELECT downloader_id, public_key_json, key_thumbprint, name, agent_version, platform, joined_at, last_seen_at FROM downloader_nodes WHERE deleted_at IS NULL ORDER BY downloader_id',
    )
    .all()
  expect(nodes.results).toEqual([
    {
      downloader_id: 'downloader-a',
      public_key_json: JSON.stringify({ kty: 'OKP', crv: 'Ed25519', x: 'key-a' }),
      key_thumbprint: 'thumb-a',
      name: 'nas',
      agent_version: null,
      platform: 'linux/amd64',
      joined_at: Date.parse('2026-11-02T00:00:00.000Z'),
      last_seen_at: null,
    },
  ])
  const enabled = await db
    .prepare('SELECT id, credentials_json FROM downloaders WHERE enabled = 1 ORDER BY id')
    .all<{ id: string; credentials_json: string }>()
  expect(enabled.results.map((row) => row.id)).toEqual(['downloader-a', 'downloader-b'])
  expect(JSON.parse(enabled.results[0].credentials_json)).toEqual(JSON.parse(AGENT_CREDENTIALS))
  const storages = createStoragesRepo(migratedDb)
  expect((await storages.listEnabled()).map((item) => item.id)).toEqual([
    'storage-a-extra',
    'storage-a-default',
    'storage-b-default',
  ])
  expect((await storages.list({ page: 1, pageSize: 20 })).items.filter((item) => item.isDefault)).toEqual([
    expect.objectContaining({ id: 'storage-a-default' }),
  ])
  expect((await storages.getDefault())?.id).toBe('storage-a-default')
  expect(
    await db
      .prepare("SELECT user_id, storage_id FROM downloads WHERE downloader_id = 'downloader-a' AND id = 'download-b'")
      .first(),
  ).toEqual({ user_id: 'user-b', storage_id: 'storage-b-default' })
})
