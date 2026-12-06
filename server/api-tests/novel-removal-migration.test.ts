import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const REMOVAL_MIGRATION = '20261205182438_remove_web_novel_data.sql'
const SETTINGS_MIGRATION = '20261206005722_site_and_user_settings.sql'

it('deletes the web novel data and keeps the rows of every other kind', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === REMOVAL_MIGRATION)
  expect(first).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, first))

  // Production-shaped rows: a member who saved a book and a novel, followed a novel, an artist and a series, and ticked
  // the novel events on their own channel; the instance's routes, deliveries and add-ons.
  const now = Date.now()
  const iso = new Date(now).toISOString()
  const user = (id: string) =>
    db
      .prepare(
        `INSERT INTO users (id, name, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
         VALUES (?, ?, 'user', 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
      )
      .bind(id, id, `subject-${id}`, iso, now, now)
  const channel = (id: string, userId: string | null, events: string[] | null) =>
    db
      .prepare(
        `INSERT INTO notification_channels (id, user_id, kind, label, config, secret_hints, language, events, created_at, updated_at)
         VALUES (?, ?, 'ntfy', 'ntfy', ?, '{}', 'zh', ?, ?, ?)`,
      )
      .bind(id, userId, JSON.stringify({ topic: id }), events && JSON.stringify(events), now, now)
  const library = (id: string, mediaKey: string, kind: string) =>
    db
      .prepare(
        `INSERT INTO library (id, user_id, media_key, kind, saved_at, created_at, updated_at)
         VALUES (?, 'member', ?, ?, ?, ?, ?)`,
      )
      .bind(id, mediaKey, kind, iso, iso, iso)
  const card = (mediaKey: string) =>
    db
      .prepare('INSERT INTO reading_cards (media_key, card, retry_at, created_at, updated_at) VALUES (?, ?, 0, ?, ?)')
      .bind(mediaKey, JSON.stringify({ kind: 'book', title: mediaKey }), now, now)
  const delivery = (id: string, event: string) =>
    db
      .prepare(
        `INSERT INTO notification_deliveries (id, channel_id, event, payload, status, deliver_after, created_at)
         VALUES (?, 'channel-member', ?, '{}', 'pending', ?, ?)`,
      )
      .bind(id, event, now, now)
  const route = (event: string) =>
    db.prepare("INSERT INTO notification_routes (event, target, enabled) VALUES (?, 'requester', 1)").bind(event)
  const task = (id: string) =>
    db
      .prepare(
        `INSERT INTO background_tasks (id, run_id, status, trigger, queued_at, created_at, updated_at)
         VALUES (?, ?, 'succeeded', 'scheduled', ?, ?, ?)`,
      )
      .bind(id, `run-${id}`, now, now, now)
  const subscription = (id: string, subject: string, key: string, mode: string) =>
    db
      .prepare(
        `INSERT INTO subscriptions (id, user_id, subject_type, subject_key, mode, display_json, created_at)
         VALUES (?, 'member', ?, ?, ?, '{"title":"t","subtitle":null,"imageUrl":null}', ?)`,
      )
      .bind(id, subject, key, mode, now)
  const addon = (id: string) =>
    db.prepare('INSERT INTO metadata_addons (id, enabled, api_key, updated_at) VALUES (?, 1, NULL, ?)').bind(id, iso)
  await db.batch([
    user('member'),
    channel('channel-member', 'member', ['request-completed', 'new-chapter', 'novel-finished', 'new-book']),
    channel('channel-other', null, null),
    library('lib-book', 'openlibrary:work:OL1W', 'book'),
    library('lib-novel', 'qidian:novel:1010868264', 'novel'),
    library('lib-film', 'tmdb:movie:550', 'movie'),
    card('openlibrary:work:OL1W'),
    card('qidian:novel:1010868264'),
    delivery('delivery-chapter', 'new-chapter'),
    delivery('delivery-finished', 'novel-finished'),
    delivery('delivery-episode', 'new-episode'),
    route('new-chapter'),
    route('novel-finished'),
    route('new-episode'),
    task('check-followed-novels'),
    task('check-service-health'),
    addon('daosearch'),
    addon('qidian'),
    addon('jjwxc'),
    addon('bangumi'),
    subscription('sub-novel', 'novel', 'qidian:novel:1010868264', 'notify'),
    subscription('sub-artist', 'artist', 'musicbrainz:artist:b10bbbfc-cf9e-42e0-be17-e2c3e1d2600d', 'auto'),
    subscription('sub-series', 'series', 'tmdb:tv:1396', 'notify'),
    db
      .prepare(
        `INSERT INTO novel_watches (media_key, last_chapter_id, last_chapter_title, chapter_count, checked_at)
         VALUES ('qidian:novel:1010868264', '3', '第3章', 3, ?)`,
      )
      .bind(now),
  ])

  // Up to the migration that replaces notification_routes with site_settings, which this test's rows predate.
  const settings = migrations.findIndex((migration) => migration.name === SETTINGS_MIGRATION)
  expect(settings).toBeGreaterThan(first)
  await applyD1Migrations(db, migrations.slice(0, settings))

  const ids = async (query: string) => ((await db.prepare(query).all<{ id: string }>()).results ?? []).map((r) => r.id)
  expect(await ids('SELECT id FROM subscriptions ORDER BY id')).toEqual(['sub-artist', 'sub-series'])
  expect(await ids('SELECT id FROM library ORDER BY id')).toEqual(['lib-book', 'lib-film'])
  expect(await ids('SELECT media_key AS id FROM reading_cards')).toEqual(['openlibrary:work:OL1W'])
  expect(await ids('SELECT id FROM notification_deliveries')).toEqual(['delivery-episode'])
  expect(await ids('SELECT event AS id FROM notification_routes')).toEqual(['new-episode'])
  expect(await ids('SELECT id FROM background_tasks')).toEqual(['check-service-health'])
  expect(await ids('SELECT id FROM metadata_addons')).toEqual(['bangumi'])
  const events = async (id: string) =>
    (
      await db
        .prepare('SELECT events FROM notification_channels WHERE id = ?')
        .bind(id)
        .first<{ events: string | null }>()
    )?.events
  expect(JSON.parse((await events('channel-member')) ?? 'null')).toEqual(['request-completed', 'new-book'])
  expect(await events('channel-other')).toBeNull()

  // The tables only novels used are gone, with their rows.
  const tables = await ids("SELECT name AS id FROM sqlite_master WHERE type = 'table' AND name LIKE 'novel_%'")
  expect(tables).toEqual([])
  // The retired add-on ids can no longer be stored.
  await expect(addon('qidian').run()).rejects.toThrow()
})
