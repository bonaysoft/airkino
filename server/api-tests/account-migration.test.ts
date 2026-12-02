import { applyD1Migrations, createExecutionContext, env } from 'cloudflare:test'
import { hashSecret } from '@server/usecases/identity'
import worker from '@server/worker'
import { expect, it } from 'vitest'
import { initialPasswords } from '../../scripts/initial-passwords'
import { SESSION_COOKIE } from './sessions'

const ORIGIN = 'https://airkino.test'
const APP_PASSWORD = 'abcd-efgh-ijkl-mnop'
const STREMIO_TOKEN = 'legacyStremioToken_0123456789abcdefghijklmn'

it('keeps an external-OIDC era account, its records and its credentials working [spec: auth/migrated-accounts]', async () => {
  const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
  const migrations = env.TEST_MIGRATIONS
  const accountsIndex = migrations.findIndex(
    (migration) => migration.name === '20261202083800_normalize_account_emails.sql',
  )
  expect(accountsIndex).toBeGreaterThan(0)
  await applyD1Migrations(db, migrations.slice(0, accountsIndex))

  const now = Date.now()
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, name, oidc_email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
         VALUES ('legacy-user', 'Mama', 'Mama@Example.test', 'user', 0, 'https://id.realmroot.dev', 'realmroot-subject', '2026-08-04', ?, ?)`,
      )
      .bind(Math.floor(now / 1000), Math.floor(now / 1000)),
    db.prepare(
      `INSERT INTO application_sessions (id, token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES ('oidc-session', 'oidc-token-hash', 'legacy-user', '2027-01-01', '2026-12-01', '2026-12-01')`,
    ),
    db
      .prepare(
        `INSERT INTO library (id, user_id, media_key, kind, tmdb_id, saved_at, created_at, updated_at)
         VALUES ('library-1', 'legacy-user', 'tmdb:movie:550', 'movie', 550, ?, ?, ?)`,
      )
      .bind(new Date(now).toISOString(), new Date(now).toISOString(), new Date(now).toISOString()),
    db
      .prepare(
        `INSERT INTO app_passwords (id, user_id, name, secret_hash, created_at, updated_at)
         VALUES ('app-password-1', 'legacy-user', 'Apple TV', ?, ?, ?)`,
      )
      .bind(await hashSecret(APP_PASSWORD), now, now),
    db
      .prepare(
        `INSERT INTO stremio_tokens (user_id, token_id, token_hash, created_at)
         VALUES ('legacy-user', 'token-1', ?, ?)`,
      )
      .bind(await hashSecret(STREMIO_TOKEN), now),
  ])

  await applyD1Migrations(db, migrations.slice(accountsIndex))
  expect(await db.prepare("SELECT name FROM sqlite_master WHERE name = 'application_sessions'").first()).toBeNull()
  expect(
    await db.prepare("SELECT email, issuer, subject, must_change_password FROM users WHERE id = 'legacy-user'").first(),
  ).toEqual({
    email: 'mama@example.test',
    issuer: 'https://id.realmroot.dev',
    subject: 'realmroot-subject',
    must_change_password: 0,
  })

  // The operator issues initial passwords (pnpm accounts:issue-passwords).
  const passwordless = await db
    .prepare('SELECT id, name, email FROM users')
    .all<{ id: string; name: string; email: string }>()
  const { statements, issued } = await initialPasswords(passwordless.results)
  await db.batch(statements.map((statement) => db.prepare(statement)))
  expect(issued).toEqual([
    { userId: 'legacy-user', name: 'Mama', email: 'mama@example.test', password: expect.any(String) },
  ])

  const migratedEnv = {
    ...env,
    DB: db,
    CONNECTOR_CREDENTIALS_SECRET: '0123456789abcdef0123456789abcdef',
    DOWNLOAD_RESOURCE_REF_SECRET: 'fedcba9876543210fedcba9876543210',
  }
  const call = (path: string, init: RequestInit = {}) =>
    worker.fetch(new Request(`${ORIGIN}${path}`, init), migratedEnv, createExecutionContext())

  const signedIn = await call('/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ email: 'mama@example.test', password: issued[0].password }),
  })
  expect(signedIn.status).toBe(200)
  const cookie = signedIn.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${SESSION_COOKIE}=`))
    ?.split(';')[0] as string
  expect((await call('/api/library/states', { headers: { cookie } })).status).toBe(403)
  const chosen = await call('/auth/password/choose', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
    body: JSON.stringify({ password: 'mama-picked-this' }),
  })
  expect(chosen.status).toBe(204)

  const states = await call('/api/library/states', { headers: { cookie } })
  expect(states.status).toBe(200)
  expect(JSON.stringify(await states.json())).toContain('tmdb:movie:550')

  const jellyfin = await call('/jellyfin/Users/AuthenticateByName', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Emby-Authorization': 'MediaBrowser Client="Infuse", Device="tv", DeviceId="tv-1", Version="8.0"',
    },
    body: JSON.stringify({ Username: 'Mama', Pw: APP_PASSWORD }),
  })
  expect(jellyfin.status).toBe(200)
  expect(await jellyfin.json()).toMatchObject({ User: { Name: 'Mama' } })

  const stremio = await call(`/stremio/${STREMIO_TOKEN}/manifest.json`)
  expect(stremio.status).toBe(200)

  // The DPoP Agent tokens of the linked Realmroot identity resolve to the same account
  // (proved end to end in dpop-resource.test.ts).
  expect(
    await db
      .prepare("SELECT id FROM users WHERE issuer = 'https://id.realmroot.dev' AND subject = 'realmroot-subject'")
      .first(),
  ).toEqual({
    id: 'legacy-user',
  })
})
