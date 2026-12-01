import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const RENAME_MIGRATION = '20261201043658_rename_zme_to_airkino.sql'

it('rewrites downloader kinds, download categories, and favorites written under the former brand', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const rename = migrations.findIndex((migration) => migration.name === RENAME_MIGRATION)
  expect(rename).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, rename))

  const downloader = (id: string, kind: string) =>
    db
      .prepare(
        `INSERT INTO downloaders (id, kind, endpoint, credentials_json, options_json, enabled, health_status, created_at, updated_at)
         VALUES (?, ?, '', '{"tokenHash":"hash"}', '{}', 1, 'unknown', '2026-11-01', '2026-11-01')`,
      )
      .bind(id, kind)
  const download = (id: string, spec: string) =>
    db
      .prepare(
        `INSERT INTO downloads (id, user_id, idempotency_key, request_hash, resource_ref, resource_kind, resource_key, downloader_id, spec_json, status, created_at, updated_at)
         VALUES (?, 'user-1', ?, 'hash', 'ref', 'release', 'tmdb:movie:550', 'agent', ?, 'submitted', '2026-11-01', '2026-11-01')`,
      )
      .bind(id, `key-${id}`, spec)
  const collection = (id: string, provider: string) =>
    db
      .prepare(
        `INSERT INTO music_collections (id, user_id, kind, provider, external_id, title, created_at, updated_at)
         VALUES (?, 'user-1', 'favorites', ?, 'favorite-songs', 'Favorites', '2026-11-01', '2026-11-01')`,
      )
      .bind(id, provider)

  await db.batch([
    db.prepare(
      `INSERT INTO users (id, name, role, disabled, issuer, subject, created_at, updated_at)
       VALUES ('user-1', 'User', 'user', 0, 'https://issuer.test', 'subject-1', 1, 1)`,
    ),
    downloader('agent', 'zme_agent'),
    downloader('cloud', 'zme_cloud'),
    downloader('zpan', 'zpan'),
    download(
      'movie',
      '{"sourceType":"magnet","uri":"magnet:?","category":"zme:movie","tags":["mediaKey=tmdb:movie:550"]}',
    ),
    download('book', '{"sourceType":"http","uri":"https://x.test/b","category":"zme:book:ebook"}'),
    download('custom', '{"sourceType":"http","uri":"https://x.test/c","category":"Movies"}'),
    download('none', '{"sourceType":"http","uri":"https://x.test/d"}'),
    collection('favorites', 'zme'),
    collection('playlist', 'netease'),
  ])

  await applyD1Migrations(db, migrations.slice(rename, rename + 1))

  const kinds = await db.prepare('SELECT id, kind FROM downloaders ORDER BY id').all<{ id: string; kind: string }>()
  expect(kinds.results).toEqual([
    { id: 'agent', kind: 'airkino_agent' },
    { id: 'cloud', kind: 'airkino_cloud' },
    { id: 'zpan', kind: 'zpan' },
  ])

  const specs = await db
    .prepare('SELECT id, spec_json FROM downloads ORDER BY id')
    .all<{ id: string; spec_json: string }>()
  expect(Object.fromEntries(specs.results.map((row) => [row.id, JSON.parse(row.spec_json)]))).toEqual({
    book: { sourceType: 'http', uri: 'https://x.test/b', category: 'airkino:book:ebook' },
    custom: { sourceType: 'http', uri: 'https://x.test/c', category: 'Movies' },
    movie: {
      sourceType: 'magnet',
      uri: 'magnet:?',
      category: 'airkino:movie',
      tags: ['mediaKey=tmdb:movie:550'],
    },
    none: { sourceType: 'http', uri: 'https://x.test/d' },
  })

  const providers = await db
    .prepare('SELECT id, provider FROM music_collections ORDER BY id')
    .all<{ id: string; provider: string }>()
  expect(providers.results).toEqual([
    { id: 'favorites', provider: 'airkino' },
    { id: 'playlist', provider: 'netease' },
  ])
})
