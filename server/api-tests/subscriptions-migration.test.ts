import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const MIGRATION = '20261205174443_subscriptions.sql'

it('turns artist and author follow requests, followed seasons and followed novels into follows [spec: requests/follows-become-subscriptions]', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === MIGRATION)
  expect(first).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, first))

  const now = Date.now()
  const user = (id: string, role = 'user') =>
    db
      .prepare(
        `INSERT INTO users (id, name, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
         VALUES (?, ?, ?, 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
      )
      .bind(id, id, role, `subject-${id}`, new Date(now).toISOString(), now, now)
  const request = (
    id: string,
    userId: string,
    mediaKey: string,
    extra: {
      season?: number
      status?: string
      follow?: boolean
      scope?: string
      format?: string
      known?: string[]
      nextSearchAt?: number
      deleted?: boolean
    } = {},
  ) =>
    db
      .prepare(
        `INSERT INTO requests (id, requested_by_user_id, media_key, season_number, status, follow, follow_scope, follow_format, follow_known_json,
           next_search_at, display_json, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        userId,
        mediaKey,
        extra.season ?? null,
        extra.status ?? 'approved',
        extra.follow || extra.scope ? 1 : 0,
        extra.scope ?? null,
        extra.format ?? null,
        extra.known ? JSON.stringify(extra.known) : null,
        extra.nextSearchAt ?? null,
        JSON.stringify({ title: `Title of ${id}`, year: null, imageUrl: `https://img.test/${id}.jpg` }),
        100,
        100,
        extra.deleted ? 100 : null,
      )
  const artist = 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711'
  const album = 'musicbrainz:release-group:a74b1b7f-71a5-4011-9441-d0b5e4122712'
  const author = 'openlibrary:author:OL31353A'
  const dueAt = now + 3_600_000
  await db.batch([
    user('ann'),
    user('ben'),
    user('cat'),
    request('artist-ann', 'ann', artist, { scope: 'all', known: [album], nextSearchAt: dueAt }),
    request('artist-ben', 'ben', artist, { scope: 'new', status: 'pending' }),
    request('artist-cat', 'cat', artist, { scope: 'new', status: 'rejected' }),
    request('author-ann', 'ann', author, { scope: 'new', format: 'both' }),
    request('album-ann', 'ann', album),
    request('s1-ann', 'ann', 'tmdb:tv:95396', { season: 1, status: 'completed', follow: true }),
    request('s2-ann', 'ann', 'tmdb:tv:95396', { season: 2, follow: true }),
    request('s3-ben', 'ben', 'tmdb:tv:95396', { season: 3, follow: false }),
    request('s1-cat', 'cat', 'tmdb:tv:1399', { season: 1, status: 'rejected', follow: true }),
    db.prepare(
      `INSERT INTO novel_follows (id, user_id, media_key, title, author, cover_url, new_chapters, ended_at, created_at)
         VALUES ('novel-ann', 'ann', 'qidian:novel:1010868264', '诡秘之主', '爱潜水的乌贼', 'https://img.test/n.jpg', 3, NULL, 50),
                ('novel-ben', 'ben', 'qidian:novel:1', '完本的书', '作者', NULL, 1, 70, 60)`,
    ),
    db.prepare(
      `INSERT INTO notification_channels (id, user_id, kind, label, config, secret_hints, language, events, created_at, updated_at)
       VALUES ('channel-ann', 'ann', 'ntfy', 'ntfy', '{"topic":"ann"}', '{}', 'zh', '["request-completed","new-book"]', 0, 0),
              ('channel-ben', 'ben', 'ntfy', 'ntfy', '{"topic":"ben"}', '{}', 'zh', NULL, 0, 0)`,
    ),
  ])

  await applyD1Migrations(db, migrations.slice(0, first + 1))

  const { results } = await db
    .prepare(
      `SELECT user_id, subject_type, subject_key, mode, scope, book_formats, known_json, new_count, display_json,
         next_check_at, checked_at, created_at, ended_at
       FROM subscriptions ORDER BY user_id, subject_type, subject_key`,
    )
    .all<Record<string, string | number | null>>()
  const follows = results.map(({ display_json, next_check_at, ...row }) => ({
    ...row,
    display: JSON.parse(String(display_json)),
    due: typeof next_check_at === 'number',
  }))
  expect(follows).toEqual([
    {
      user_id: 'ann',
      subject_type: 'artist',
      subject_key: artist,
      mode: 'auto',
      scope: 'all',
      book_formats: null,
      known_json: JSON.stringify([album]),
      new_count: 0,
      display: { title: 'Title of artist-ann', subtitle: null, imageUrl: 'https://img.test/artist-ann.jpg' },
      due: true,
      checked_at: null,
      created_at: 100,
      ended_at: null,
    },
    {
      user_id: 'ann',
      subject_type: 'author',
      subject_key: author,
      mode: 'auto',
      scope: 'new',
      book_formats: 'both',
      known_json: null,
      new_count: 0,
      display: { title: 'Title of author-ann', subtitle: null, imageUrl: 'https://img.test/author-ann.jpg' },
      due: true,
      checked_at: null,
      created_at: 100,
      ended_at: null,
    },
    {
      user_id: 'ann',
      subject_type: 'novel',
      subject_key: 'qidian:novel:1010868264',
      mode: 'notify',
      scope: null,
      book_formats: null,
      known_json: null,
      new_count: 3,
      display: { title: '诡秘之主', subtitle: '爱潜水的乌贼', imageUrl: 'https://img.test/n.jpg' },
      due: false,
      checked_at: null,
      created_at: 50,
      ended_at: null,
    },
    {
      // The newest season Ann followed: later ones are requested as they air.
      user_id: 'ann',
      subject_type: 'series',
      subject_key: 'tmdb:tv:95396',
      mode: 'auto',
      scope: null,
      book_formats: null,
      known_json: '[2]',
      new_count: 0,
      display: { title: 'Title of s1-ann', subtitle: null, imageUrl: 'https://img.test/s1-ann.jpg' },
      due: true,
      checked_at: null,
      created_at: 100,
      ended_at: null,
    },
    {
      user_id: 'ben',
      subject_type: 'artist',
      subject_key: artist,
      mode: 'auto',
      scope: 'new',
      book_formats: null,
      known_json: null,
      new_count: 0,
      display: { title: 'Title of artist-ben', subtitle: null, imageUrl: 'https://img.test/artist-ben.jpg' },
      due: true,
      checked_at: null,
      created_at: 100,
      ended_at: null,
    },
    {
      user_id: 'ben',
      subject_type: 'novel',
      subject_key: 'qidian:novel:1',
      mode: 'notify',
      scope: null,
      book_formats: null,
      known_json: null,
      new_count: 1,
      display: { title: '完本的书', subtitle: '作者', imageUrl: null },
      due: false,
      checked_at: null,
      created_at: 60,
      ended_at: 70,
    },
  ])
  // Ann's artist follow keeps its next check.
  const annArtist = await db
    .prepare("SELECT next_check_at FROM subscriptions WHERE user_id = 'ann' AND subject_type = 'artist'")
    .first<{ next_check_at: number }>()
  expect(annArtist?.next_check_at).toBe(dueAt)

  // Every artist and author request is withdrawn, a rejected one too: an artist or an author is no
  // longer requested. Other requests stay as they were.
  const live = await db
    .prepare('SELECT id, status, subscription_id FROM requests WHERE deleted_at IS NULL ORDER BY id')
    .all<{ id: string; status: string; subscription_id: string | null }>()
  expect(live.results).toEqual([
    { id: 'album-ann', status: 'approved', subscription_id: null },
    { id: 's1-ann', status: 'completed', subscription_id: null },
    { id: 's1-cat', status: 'rejected', subscription_id: null },
    { id: 's2-ann', status: 'approved', subscription_id: null },
    { id: 's3-ben', status: 'approved', subscription_id: null },
  ])
  const columns = await db.prepare("SELECT name FROM pragma_table_info('requests')").all<{ name: string }>()
  expect(columns.results.map((column) => column.name)).not.toEqual(
    expect.arrayContaining([expect.stringMatching(/^follow/)]),
  )
  expect(columns.results.map((column) => column.name)).toContain('subscription_id')
  const novelFollows = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'novel_follows'")
    .first()
  expect(novelFollows).toBeNull()

  // A member's channel that lists its events turns new-works on.
  const events = await db
    .prepare('SELECT id, events FROM notification_channels ORDER BY id')
    .all<{ id: string; events: string | null }>()
  expect(events.results).toEqual([
    { id: 'channel-ann', events: '["request-completed","new-book","new-works"]' },
    { id: 'channel-ben', events: null },
  ])
})
