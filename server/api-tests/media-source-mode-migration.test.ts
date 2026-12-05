import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

it('removes obsolete media source modes and the sync trigger while preserving connections', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const index = migrations.findIndex((migration) => migration.name.endsWith('_drop_legacy_media_source_mode.sql'))
  expect(index).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, index))

  const rows = [
    { id: 'with-mode', options: { connection: 'direct', mode: 'managed', language: 'en-US' } },
    { id: 'without-mode', options: { connection: 'proxy', nested: { mode: 'preserve' } } },
    { id: 'null-mode', options: { connection: 'proxy', mode: null } },
  ]
  await db.batch(
    rows.map(({ id, options }) =>
      db
        .prepare(
          "INSERT INTO media_sources (id, kind, options_json, created_at, updated_at) VALUES (?, 'musicbrainz', ?, '', '')",
        )
        .bind(id, JSON.stringify(options)),
    ),
  )

  const cleanup = migrations[index]
  for (let run = 0; run < 2; run++) {
    await db.batch(cleanup.queries.map((query) => db.prepare(query)))
    const { results } = await db.prepare('SELECT id, options_json FROM media_sources').all<{
      id: string
      options_json: string
    }>()
    expect(Object.fromEntries(results.map((row) => [row.id, JSON.parse(row.options_json)]))).toEqual({
      'with-mode': { connection: 'direct', language: 'en-US' },
      'without-mode': { connection: 'proxy', nested: { mode: 'preserve' } },
      'null-mode': { connection: 'proxy' },
    })
  }
  expect(
    await db.prepare("SELECT name FROM sqlite_master WHERE name = 'media_sources_sync_legacy_connection'").first(),
  ).toBeNull()
  await expect(
    db.prepare('UPDATE media_sources SET options_json = \'{"connection":"invalid"}\'').run(),
  ).rejects.toThrow('CHECK constraint failed')
})
