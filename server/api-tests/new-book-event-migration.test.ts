import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'

const NEW_BOOK_MIGRATION = '20261205030118_member_channels_new_book_event.sql'

it("turns the new-book event on for member channels saved before it existed, so a followed author's new book is told [spec: books/author-follow]", async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const first = migrations.findIndex((migration) => migration.name === NEW_BOOK_MIGRATION)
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
  const channel = (id: string, userId: string | null, events: string[] | null) =>
    db
      .prepare(
        `INSERT INTO notification_channels (id, user_id, kind, label, config, secret_hints, language, events, created_at, updated_at)
         VALUES (?, ?, 'ntfy', 'ntfy', ?, '{}', 'zh', ?, ?, ?)`,
      )
      .bind(id, userId, JSON.stringify({ topic: id }), events && JSON.stringify(events), now, now)
  await db.batch([
    user('member'),
    user('early'),
    channel('channel-member', 'member', ['request-completed']),
    channel('channel-early', 'early', ['new-book']),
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
  expect(JSON.parse((await events('channel-member')) ?? 'null')).toEqual(['request-completed', 'new-book', 'new-works'])
  expect(JSON.parse((await events('channel-early')) ?? 'null')).toEqual(['new-book', 'new-works'])
  expect(await events('channel-admin')).toBeNull()
})
