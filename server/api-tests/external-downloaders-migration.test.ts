import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const REMOVAL_MIGRATION = '20261201051322_remove_external_downloaders.sql'

it('removes external downloaders and their downloads while leaving the Airkino downloader untouched [spec: downloads/legacy-downloaders-removed]', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const removal = migrations.findIndex((migration) => migration.name === REMOVAL_MIGRATION)
  expect(removal).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, removal))

  const downloader = (id: string, kind: string) =>
    db
      .prepare(
        `INSERT INTO downloaders (id, kind, endpoint, credentials_json, options_json, enabled, health_status, created_at, updated_at)
         VALUES (?, ?, '', '{}', '{}', 1, 'unknown', '2026-11-01', '2026-11-01')`,
      )
      .bind(id, kind)
  const download = (id: string, downloaderId: string) =>
    db
      .prepare(
        `INSERT INTO downloads (id, user_id, idempotency_key, request_hash, resource_ref, resource_kind, resource_key, downloader_id, storage_id, spec_json, status, created_at, updated_at)
         VALUES (?, 'user-1', ?, 'hash', 'ref', 'release', 'tmdb:movie:550', ?, 'storage-1', '{"sourceType":"magnet","uri":"magnet:?"}', 'completed', '2026-11-01', '2026-11-01')`,
      )
      .bind(id, `key-${id}`, downloaderId)
  const upload = (id: string, downloadId: string) =>
    db
      .prepare(
        `INSERT INTO download_uploads (id, download_id, storage_id, object_key, file_name, total_bytes, part_size_bytes, part_count, provider_upload_id, status, expires_at, created_at, updated_at)
         VALUES (?, ?, 'storage-1', 'movies/a.mkv', 'a.mkv', 1, 1, 1, 'upload', 'completed', 1, 1, 1)`,
      )
      .bind(id, downloadId)
  const dispatch = (id: string, downloaderId: string) =>
    db
      .prepare(
        `INSERT INTO download_dispatch_records (id, user_id, resource_kind, resource_key, lane_key, downloader_id, status, created_at, updated_at)
         VALUES (?, 'user-1', 'movie', 'tmdb:movie:550', 'lane', ?, 'accepted', '2026-11-01', '2026-11-01')`,
      )
      .bind(id, downloaderId)
  const request = (id: string, downloadId: string) =>
    db
      .prepare(
        `INSERT INTO requests (id, requested_by_user_id, media_key, status, download_id, display_json, created_at, updated_at)
         VALUES (?, 'user-1', ?, 'completed', ?, '{}', 1, 1)`,
      )
      .bind(id, `tmdb:movie:${id}`, downloadId)

  await db.batch([
    db.prepare(
      `INSERT INTO users (id, name, role, disabled, issuer, subject, created_at, updated_at)
       VALUES ('user-1', 'User', 'user', 0, 'https://issuer.test', 'subject-1', 1, 1)`,
    ),
    db.prepare(
      `INSERT INTO storages (id, name, kind, endpoint, bucket, credentials_encrypted, created_at, updated_at)
       VALUES ('storage-1', 'Storage', 's3', 'https://s3.test', 'media', 'secret', 1, 1)`,
    ),
    downloader('agent', 'airkino_agent'),
    downloader('qbittorrent', 'qbittorrent'),
    downloader('transmission', 'transmission'),
    downloader('aria2', 'aria2'),
    downloader('zpan', 'zpan'),
    downloader('cloud', 'airkino_cloud'),
    download('agent-download', 'agent'),
    download('qbittorrent-download', 'qbittorrent'),
    download('zpan-download', 'zpan'),
    upload('agent-upload', 'agent-download'),
    upload('qbittorrent-upload', 'qbittorrent-download'),
    dispatch('agent-dispatch', 'agent'),
    dispatch('aria2-dispatch', 'aria2'),
    request('agent-request', 'agent-download'),
    request('qbittorrent-request', 'qbittorrent-download'),
  ])

  await applyD1Migrations(db, migrations.slice(removal, removal + 1))

  const ids = async (table: string) =>
    (await db.prepare(`SELECT id FROM ${table} ORDER BY id`).all<{ id: string }>()).results.map((row) => row.id)
  expect(await ids('downloaders')).toEqual(['agent'])
  expect(await ids('downloads')).toEqual(['agent-download'])
  expect(await ids('download_uploads')).toEqual(['agent-upload'])
  expect(await ids('download_dispatch_records')).toEqual(['agent-dispatch'])
  const requests = await db
    .prepare('SELECT id, download_id FROM requests ORDER BY id')
    .all<{ id: string; download_id: string | null }>()
  expect(requests.results).toEqual([
    { id: 'agent-request', download_id: 'agent-download' },
    { id: 'qbittorrent-request', download_id: null },
  ])
})
