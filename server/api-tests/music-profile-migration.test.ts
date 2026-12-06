import { applyD1Migrations, env } from 'cloudflare:test'
import { app } from '@server/app'
import type { Env } from '@server/env'
import worker from '@server/worker'
import { afterEach, expect, it, vi } from 'vitest'
import { fakeNetease } from './netease-fake'
import { sessionCookie, sessionInsert } from './sessions'

const PROFILE_LINK_MIGRATION = '20261204205754_music_connectors_link_profiles.sql'
// Member state and song lists moved onto the catalog here, carrying no rows.
const MEMBER_STATE_MIGRATION = '20261206083033_drop_member_state_tables.sql'

afterEach(() => vi.unstubAllGlobals())

it('turns every NetEase sign-in into a link to the same profile that keeps its playlists and syncs [spec: imports/music-profile-migrated]', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === PROFILE_LINK_MIGRATION)
  expect(first).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, first))

  // Production-shaped rows: two members who signed in to NetEase, one whose sign-in had lapsed,
  // with a chosen playlist, its songs and automatic requests, next to Douban and Trakt.
  const at = '2026-11-01T00:00:00.000Z'
  const connector = (
    id: string,
    user: string,
    kind: string,
    account: string,
    credentials: string | null,
    status = 'connected',
  ) =>
    db
      .prepare(
        `INSERT INTO connectors (id, user_id, kind, external_account_id, display_name, settings_json, credentials_encrypted, status, enabled, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, 'Listener', ?, ?, ?, 1, ?, ?, ?)`,
      )
      .bind(
        id,
        user,
        kind,
        account,
        kind === 'netease'
          ? '{"playlistSelectionRevision":"rev-1","playlistSelectionIds":"[\\"collection-morning\\"]"}'
          : '{}',
        credentials,
        status,
        status === 'connected' ? null : 'Connector synchronization failed.',
        at,
        at,
      )
  await db.batch([
    ...['member', 'lapsed'].map((id) =>
      db
        .prepare(`INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES (?, ?, ?, 'user', 1, 1)`)
        .bind(id, id, `${id}@airkino.test`),
    ),
    connector('netease-member', 'member', 'netease', '32953014', 'v1.sealed-member-cookies'),
    connector('netease-lapsed', 'lapsed', 'netease', '77', 'v1.sealed-lapsed-cookies', 'reauth_required'),
    connector('douban-member', 'member', 'douban', 'douban-profile', null),
    connector('trakt-member', 'member', 'trakt', 'saltbo', 'v1.sealed-trakt-tokens'),
    db.prepare(
      `INSERT INTO music_collections (id, user_id, connector_id, kind, provider, external_id, title, track_count, library_added_at, created_at, updated_at) VALUES ('collection-morning', 'member', 'netease-member', 'playlist', 'netease', '9001', 'Morning', 1, '${at}', '${at}', '${at}'), ('collection-evening', 'member', 'netease-member', 'playlist', 'netease', '9002', 'Evening', 1, NULL, '${at}', '${at}')`,
    ),
    db.prepare(
      `INSERT INTO music_tracks (id, provider, external_id, media_key, title, created_at, updated_at) VALUES ('track-501', 'netease', '501', 'netease:track:501', 'Sunrise', '${at}', '${at}')`,
    ),
    db.prepare(
      `INSERT INTO music_collection_tracks (collection_id, track_id, position) VALUES ('collection-morning', 'track-501', 0)`,
    ),
    db.prepare(
      `INSERT INTO media_subscriptions (id, user_id, subject_type, subject_key, config_json, enabled, created_at, updated_at) VALUES ('subscription-morning', 'member', 'music_collection', 'collection-morning', '{}', 1, '${at}', '${at}')`,
    ),
    db.prepare(
      `INSERT INTO connector_login_attempts (id, user_id, kind, purpose, method, status, expires_at, created_at, updated_at) VALUES ('attempt-member', 'member', 'netease', 'connector', 'qr', 'connected', '${at}', '${at}', '${at}'), ('attempt-source', 'member', 'netease', 'music_source', 'qr', 'connected', '${at}', '${at}', '${at}')`,
    ),
  ])

  const memberState = migrations.findIndex((migration) => migration.name === MEMBER_STATE_MIGRATION)
  expect(memberState).toBeGreaterThan(first)
  await applyD1Migrations(db, migrations.slice(first, memberState))

  const all = async (sql: string) => (await db.prepare(sql).all<Record<string, unknown>>()).results
  // The same rows link the same profiles; the sign-ins are forgotten, a lapsed one works again.
  expect(
    await all('SELECT id, kind, external_account_id, credentials_encrypted, status FROM connectors ORDER BY id'),
  ).toEqual([
    {
      id: 'douban-member',
      kind: 'douban',
      external_account_id: 'douban-profile',
      credentials_encrypted: null,
      status: 'connected',
    },
    {
      id: 'netease-lapsed',
      kind: 'netease',
      external_account_id: '77',
      credentials_encrypted: null,
      status: 'connected',
    },
    {
      id: 'netease-member',
      kind: 'netease',
      external_account_id: '32953014',
      credentials_encrypted: null,
      status: 'connected',
    },
    // Trakt still signs in.
    {
      id: 'trakt-member',
      kind: 'trakt',
      external_account_id: 'saltbo',
      credentials_encrypted: 'v1.sealed-trakt-tokens',
      status: 'connected',
    },
  ])
  // Playlists, the choice of which sync, their songs and automatic requests stay.
  expect(await all('SELECT id, library_added_at, automatic_requests FROM music_collections ORDER BY id')).toEqual([
    { id: 'collection-evening', library_added_at: null, automatic_requests: 0 },
    { id: 'collection-morning', library_added_at: at, automatic_requests: 1 },
  ])
  expect(await all('SELECT collection_id, track_id FROM music_collection_tracks')).toEqual([
    { collection_id: 'collection-morning', track_id: 'track-501' },
  ])
  // Members no longer sign in to a music service; the administrator's source sign-in stays.
  expect(await all('SELECT id FROM connector_login_attempts')).toEqual([{ id: 'attempt-source' }])

  // The catalog's lists start empty: the playlists table goes, and a playlist is chosen again.
  await applyD1Migrations(db, migrations.slice(memberState))
  expect(await db.prepare("SELECT name FROM sqlite_master WHERE name = 'music_collections'").first()).toBeNull()

  // The next sync reads the profile with no member credentials.
  const sent: Array<Record<string, unknown>> = []
  const migratedEnv = {
    ...env,
    DB: db,
    MEDIA_DOWNLOAD_DISPATCH: { send: async (message: Record<string, unknown>) => void sent.push(message) },
  } as unknown as Env
  const netease = fakeNetease()
  vi.stubGlobal('fetch', netease.fetch)
  const token = crypto.randomUUID()
  await sessionInsert(db, 'member', token).run()
  const queued = await app.fetch(
    new Request('https://airkino.test/api/connector-sync-jobs', {
      method: 'POST',
      headers: {
        cookie: await sessionCookie(token),
        'content-type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ connectorId: 'netease-member' }),
    }),
    migratedEnv,
  )
  expect(queued.status).toBe(201)
  for (const body of sent.filter((message) => message.type === 'job')) {
    await worker.queue(
      { messages: [{ body, ack: vi.fn(), retry: vi.fn() }] } as unknown as MessageBatch<never>,
      migratedEnv as never,
    )
  }
  expect(netease.cookies.length).toBeGreaterThan(0)
  expect(netease.cookies.every((cookie) => !cookie.includes('member-cookies'))).toBe(true)
  expect(await all("SELECT status, last_error, last_result_json FROM connectors WHERE id = 'netease-member'")).toEqual([
    {
      status: 'connected',
      last_error: null,
      last_result_json: JSON.stringify({
        capability: 'music.playlists.read',
        playlists: 2,
        selectedPlaylists: 0,
        tracks: 0,
      }),
    },
  ])
  // The service's playlists are offered for choosing; none is synced until the member chooses it again.
  const [offered] = await all("SELECT playlists FROM connectors WHERE id = 'netease-member'")
  expect(
    (JSON.parse(String(offered?.playlists ?? '[]')) as Array<{ externalId: string }>)
      .map((item) => item.externalId)
      .sort(),
  ).toEqual(['9001', '9002'])
  expect(await all("SELECT id FROM subscriptions WHERE source = 'playlist'")).toEqual([])
})
