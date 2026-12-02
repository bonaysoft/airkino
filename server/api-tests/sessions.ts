import { makeSignature } from 'better-auth/crypto'

/** BETTER_AUTH_SECRET in the api test environment (vitest.config.ts). */
export const TEST_AUTH_SECRET = 'api-test-better-auth-secret-0123456789abcdef'
export const SESSION_COOKIE = '__Secure-airkino.session_token'

/** A Better Auth session row for `userId`, valid for an hour, keyed by `token`. */
export function sessionInsert(db: D1Database, userId: string, token: string): D1PreparedStatement {
  const now = Date.now()
  return db
    .prepare(
      `INSERT INTO sessions (id, token, user_id, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), token, userId, now + 3_600_000, now, now)
}

/** The signed session cookie a browser sends for the session keyed by `token`. */
export async function sessionCookie(token: string): Promise<string> {
  const signature = await makeSignature(token, TEST_AUTH_SECRET)
  return `${SESSION_COOKIE}=${encodeURIComponent(`${token}.${signature}`)}`
}
