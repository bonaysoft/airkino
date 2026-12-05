import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const MIGRATION = '20261205165744_requests_per_work.sql'

it("keeps the earliest of a work's open requests, withdraws the rest and marks each withdrawn requester's list [spec: requests/one-per-work-migration]", async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === MIGRATION)
  expect(first).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, first))

  const now = Date.now()
  const user = (id: string) =>
    db
      .prepare(
        `INSERT INTO users (id, name, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
         VALUES (?, ?, 'user', 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
      )
      .bind(id, id, `subject-${id}`, new Date(now).toISOString(), now, now)
  const request = (
    id: string,
    userId: string,
    mediaKey: string,
    createdAt: number,
    extra: { season?: number; format?: string; status?: string; follow?: boolean; title?: string } = {},
  ) =>
    db
      .prepare(
        `INSERT INTO requests (id, requested_by_user_id, media_key, season_number, book_format, status, follow, follow_scope, display_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        userId,
        mediaKey,
        extra.season ?? null,
        extra.format ?? null,
        extra.status ?? 'pending',
        extra.follow ? 1 : 0,
        mediaKey.includes(':artist:') ? 'new' : null,
        JSON.stringify({ title: extra.title ?? mediaKey, year: null, imageUrl: 'https://img.test/cover.jpg' }),
        createdAt,
        createdAt,
      )
  const watched = '2025-01-02T00:00:00.000Z'
  const album = 'musicbrainz:release-group:a74b1b7f-71a5-4011-9441-d0b5e4122711'
  const song = 'musicbrainz:recording:a74b1b7f-71a5-4011-9441-d0b5e4122711'
  const artist = 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711'
  await db.batch([
    user('ann'),
    user('ben'),
    user('cat'),
    request('film-ann', 'ann', 'tmdb:movie:550', 1),
    request('film-ben', 'ben', 'tmdb:movie:550', 2, { status: 'approved' }),
    request('film-cat', 'cat', 'tmdb:movie:550', 3),
    request('season-ann', 'ann', 'tmdb:tv:1399', 1, { season: 1 }),
    request('season-ben', 'ben', 'tmdb:tv:1399', 2, { season: 1 }),
    request('season-two-ben', 'ben', 'tmdb:tv:1399', 2, { season: 2 }),
    request('audio-ann', 'ann', 'isbn:book:9780441013593', 1, { format: 'audiobook' }),
    request('audio-ben', 'ben', 'isbn:book:9780441013593', 2, { format: 'audiobook' }),
    request('ebook-ben', 'ben', 'isbn:book:9780441013593', 2),
    request('album-ann', 'ann', album, 1),
    request('album-ben', 'ben', album, 2),
    request('song-ann', 'ann', song, 1, { title: 'Paranoid Android · Radiohead' }),
    request('song-ben', 'ben', song, 2, { title: 'Paranoid Android · Radiohead' }),
    request('artist-ann', 'ann', artist, 1, { status: 'approved', follow: true }),
    request('artist-ben', 'ben', artist, 2, { status: 'approved', follow: true }),
    request('followed-ann', 'ann', 'tmdb:tv:95396', 1, { season: 3, status: 'completed', follow: true }),
    db
      .prepare(
        `INSERT INTO library (id, user_id, media_key, kind, tmdb_id, saved_at, watched_at, created_at, updated_at)
         VALUES ('cat-film', 'cat', 'tmdb:movie:550', 'movie', 550, ?, ?, ?, ?)`,
      )
      .bind(watched, watched, watched, watched),
  ])

  await applyD1Migrations(db, migrations.slice(0, first + 1))

  const live = await db
    .prepare('SELECT id, status FROM requests WHERE deleted_at IS NULL ORDER BY id')
    .all<{ id: string; status: string }>()
  expect(Object.fromEntries(live.results.map((row) => [row.id, row.status]))).toEqual({
    'album-ann': 'pending',
    'artist-ann': 'approved',
    'artist-ben': 'approved',
    'audio-ann': 'pending',
    'ebook-ben': 'pending',
    'film-ann': 'pending',
    // A followed season a download completed stays open until the season has ended.
    'followed-ann': 'approved',
    'season-ann': 'pending',
    'season-two-ben': 'pending',
    'song-ann': 'pending',
  })

  const library = await db
    .prepare('SELECT user_id, media_key, kind, tmdb_id, saved_at, watched_at FROM library ORDER BY user_id, media_key')
    .all<{
      user_id: string
      media_key: string
      kind: string
      tmdb_id: number | null
      saved_at: string
      watched_at: string | null
    }>()
  expect(library.results.map(({ saved_at, ...row }) => ({ ...row, saved: Boolean(saved_at) }))).toEqual([
    {
      user_id: 'ben',
      media_key: 'isbn:book:9780441013593',
      kind: 'book',
      tmdb_id: null,
      watched_at: null,
      saved: true,
    },
    { user_id: 'ben', media_key: 'tmdb:movie:550', kind: 'movie', tmdb_id: 550, watched_at: null, saved: true },
    { user_id: 'ben', media_key: 'tmdb:tv:1399', kind: 'tv', tmdb_id: 1399, watched_at: null, saved: true },
    // A mark the member already made is left alone.
    { user_id: 'cat', media_key: 'tmdb:movie:550', kind: 'movie', tmdb_id: 550, watched_at: watched, saved: true },
  ])

  const albums = await db
    .prepare("SELECT user_id, external_id, title, cover_url FROM music_collections WHERE kind = 'album'")
    .all()
  expect(albums.results).toEqual([
    { user_id: 'ben', external_id: album, title: album, cover_url: 'https://img.test/cover.jpg' },
  ])
  const liked = await db
    .prepare(
      `SELECT c.user_id, c.track_count, t.media_key, t.title, t.artists_json, ct.position
       FROM music_collection_tracks ct
       JOIN music_collections c ON c.id = ct.collection_id
       JOIN music_tracks t ON t.id = ct.track_id
       WHERE c.external_id = 'favorite-songs'`,
    )
    .all()
  expect(liked.results).toEqual([
    {
      user_id: 'ben',
      track_count: 1,
      media_key: song,
      title: 'Paranoid Android',
      artists_json: '["Radiohead"]',
      position: 0,
    },
  ])
})
