import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const MIGRATION = '20261205172345_playlist_automatic_requests.sql'
// Later, playlists moved onto the catalog's lists, carrying no rows; this checks the step before.
const MEMBER_STATE_MIGRATION = '20261206083033_drop_member_state_tables.sql'

it("moves each playlist's enabled automatic requests onto the playlist and drops media_subscriptions [spec: music/playlist-auto-download-matched]", async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === MIGRATION)
  expect(first).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, first))

  const at = '2026-12-01T00:00:00.000Z'
  const checked = '2026-12-04T08:00:00.000Z'
  const now = Date.parse(at)
  const user = (id: string) =>
    db
      .prepare(
        `INSERT INTO users (id, name, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
         VALUES (?, ?, 'user', 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
      )
      .bind(id, id, `subject-${id}`, at, now, now)
  const playlist = (id: string, userId: string) =>
    db
      .prepare(
        `INSERT INTO music_collections (id, user_id, kind, provider, external_id, title, track_count, library_added_at, created_at, updated_at)
         VALUES (?, ?, 'playlist', 'netease', ?, ?, 0, ?, ?, ?)`,
      )
      .bind(id, userId, id, id, at, at, at)
  const subscription = (id: string, userId: string, collectionId: string, enabled: boolean, evaluated: string | null) =>
    db
      .prepare(
        `INSERT INTO media_subscriptions (id, user_id, subject_type, subject_key, config_json, enabled, last_evaluated_at, created_at, updated_at)
         VALUES (?, ?, 'music_collection', ?, '{}', ?, ?, ?, ?)`,
      )
      .bind(id, userId, collectionId, enabled ? 1 : 0, evaluated, at, at)
  await db.batch([
    user('ann'),
    user('ben'),
    playlist('on', 'ann'),
    playlist('off', 'ann'),
    playlist('never', 'ann'),
    playlist('bens', 'ben'),
    subscription('s-on', 'ann', 'on', true, checked),
    subscription('s-off', 'ann', 'off', false, checked),
    // A row naming another member's playlist turns nothing on.
    subscription('s-stray', 'ann', 'bens', true, checked),
  ])

  const last = migrations.findIndex((migration) => migration.name === MEMBER_STATE_MIGRATION)
  expect(last).toBeGreaterThan(first)
  await applyD1Migrations(db, migrations.slice(first, last))

  const rows = await db
    .prepare('SELECT id, automatic_requests, requests_checked_at FROM music_collections ORDER BY id')
    .all()
  expect(rows.results).toEqual([
    { id: 'bens', automatic_requests: 0, requests_checked_at: null },
    { id: 'never', automatic_requests: 0, requests_checked_at: null },
    { id: 'off', automatic_requests: 0, requests_checked_at: null },
    { id: 'on', automatic_requests: 1, requests_checked_at: checked },
  ])
  const table = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'media_subscriptions'")
    .first()
  expect(table).toBeNull()
})
