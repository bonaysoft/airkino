import { applyD1Migrations, env } from 'cloudflare:test'
import { resetMetadataCloudListings } from '@server/adapters/gateways/metadata-cloud'
import { app } from '@server/app'
import { createDeps } from '@server/composition'
import type { Env } from '@server/env'
import { checkFollowedNovels } from '@server/usecases/novel-follows'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AIRMETA, fakeNovelSources } from './novel-sources-fake'
import { sessionCookie, sessionInsert } from './sessions'

const NOVEL_EVENTS_MIGRATION = '20261204235006_member_channels_novel_events.sql'
const ORIGIN = 'https://airkino.test'
const HOUR = 60 * 60 * 1000

beforeEach(resetMetadataCloudListings)
afterEach(() => vi.unstubAllGlobals())

it('turns the novel events on for member channels saved before they existed, so their followers are told [spec: novels/follow-new-chapters]', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === NOVEL_EVENTS_MIGRATION)
  expect(first).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, first))

  // Production-shaped rows: a member whose own channel ticked the events of the day, one who had
  // already been given new-chapter, and an administrator's channel, which has no event list.
  const now = Date.now()
  const user = (id: string, role: 'user' | 'admin') =>
    db
      .prepare(
        `INSERT INTO users (id, name, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
         VALUES (?, ?, ?, 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
      )
      .bind(id, id, role, `subject-${id}`, new Date(now).toISOString(), now, now)
  const channel = (id: string, userId: string | null, events: string[] | null) =>
    db
      .prepare(
        `INSERT INTO notification_channels (id, user_id, kind, label, config, secret_hints, language, events, created_at, updated_at)
         VALUES (?, ?, 'ntfy', 'ntfy', ?, '{}', 'zh', ?, ?, ?)`,
      )
      .bind(id, userId, JSON.stringify({ topic: id }), events && JSON.stringify(events), now, now)
  await db.batch([
    user('member', 'user'),
    user('early', 'user'),
    user('admin', 'admin'),
    channel('channel-member', 'member', ['request-completed', 'new-episode']),
    channel('channel-early', 'early', ['new-chapter']),
    channel('channel-admin', null, null),
  ])

  await applyD1Migrations(db, migrations)

  const events = async (id: string) =>
    (
      await db
        .prepare('SELECT events FROM notification_channels WHERE id = ?')
        .bind(id)
        .first<{ events: string | null }>()
    )?.events
  expect(JSON.parse((await events('channel-member')) ?? 'null')).toEqual([
    'request-completed',
    'new-episode',
    'new-chapter',
    'novel-finished',
    // A later migration turns on new-book the same way.
    'new-book',
  ])
  expect(JSON.parse((await events('channel-early')) ?? 'null')).toEqual(['new-chapter', 'novel-finished', 'new-book'])
  expect(await events('channel-admin')).toBeNull()

  // The member follows a novel without touching Settings, and is told of its new chapters.
  const migratedEnv = {
    ...env,
    DB: db,
    AIRMETA_ORIGIN: AIRMETA,
    connectorCredentialsSecret: '0123456789abcdef0123456789abcdef',
  } as unknown as Env
  const id = String(3_000_000 + Math.floor(Math.random() * 1_000_000))
  const key = `qidian:novel:${id}`
  const sources = fakeNovelSources(id)
  const session = async (userId: string) => {
    const token = crypto.randomUUID()
    await sessionInsert(db, userId, token).run()
    return sessionCookie(token)
  }
  const daoSearch = await app.fetch(
    new Request(`${ORIGIN}/api/metadata/addons/daosearch`, {
      method: 'PATCH',
      headers: { cookie: await session('admin'), 'content-type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: true, apiKey: 'dao-test-5678' }),
    }),
    migratedEnv,
  )
  expect(daoSearch.status).toBe(200)
  const followed = await app.fetch(
    new Request(`${ORIGIN}/api/novel-follows/${key}`, { method: 'PUT', headers: { cookie: await session('member') } }),
    migratedEnv,
  )
  expect(followed.status).toBe(200)

  sources.state.chapters = 4
  await checkFollowedNovels(createDeps(migratedEnv), ORIGIN, Date.now() + HOUR + 60_000)
  const { results } = await db
    .prepare("SELECT event, payload FROM notification_deliveries WHERE channel_id = 'channel-member'")
    .all<{ event: string; payload: string }>()
  expect(results.map((row) => ({ event: row.event, payload: JSON.parse(row.payload) }))).toEqual([
    {
      event: 'new-chapter',
      payload: { title: '诡秘之主', count: 2, chapter: '第4章', link: `${ORIGIN}/novels/qidian-${id}` },
    },
  ])
})
