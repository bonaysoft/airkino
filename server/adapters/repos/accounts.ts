import { passkey as passkeyPlugin } from '@better-auth/passkey'
import type { Mailer } from '@server/adapters/gateways/mailer'
import type { AppConfig } from '@server/config'
import type { createDb } from '@server/db/client'
import { account, passkey, requestPolicies, session, signInLockouts, user, verification } from '@server/db/schema'
import { type Accounts, type AuthenticatedUser, MIN_PASSWORD_LENGTH } from '@server/usecases/identity'
import { INTERFACE_LANGUAGES, type InterfaceLanguage } from '@shared/types'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api'
import { admin } from 'better-auth/plugins'
import { eq, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

/** Consecutive failed password sign-ins for one email before it is locked. */
export const LOCKOUT_FAILURES = 5
export const LOCKOUT_MS = 5 * 60_000
/** How long a password-reset link stays valid. */
export const RESET_LINK_SECONDS = 30 * 60

export function createAccounts(db: Db, config: AppConfig, mailer: Mailer | undefined): Accounts {
  let auth: ReturnType<typeof createAuth> | undefined
  const instance = () => {
    auth ??= createAuth(db, config, mailer)
    return auth
  }

  return {
    passwordResetByEmail: Boolean(mailer),

    handle(request) {
      return instance().handler(request)
    },

    async getSession(headers) {
      const result = await instance().api.getSession({ headers })
      if (!result) return null
      return {
        id: result.session.id,
        expiresAt: result.session.expiresAt.toISOString(),
        user: toUser(result.user),
      }
    },

    async setupRequired() {
      const rows = await db.select({ id: user.id }).from(user).limit(1)
      return rows.length === 0
    },

    async createFirstAdministrator(input, headers) {
      const context = await instance().$context
      const passwordHash = await context.password.hash(input.password)
      const id = crypto.randomUUID()
      const now = Date.now()
      // One transaction: the user is inserted only into an empty table, and its password only
      // when that insert happened, so two concurrent first visits cannot both become administrator.
      const d1 = db.$client
      const [claimed] = await d1.batch([
        d1
          .prepare(
            `INSERT INTO users (id, name, email, email_verified, role, disabled, must_change_password, created_at, updated_at)
             SELECT ?, ?, ?, 0, 'admin', 0, 0, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`,
          )
          .bind(id, input.name, input.email, Math.floor(now / 1000), Math.floor(now / 1000)),
        d1
          .prepare(
            `INSERT INTO accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
             SELECT ?, ?, 'credential', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
          )
          .bind(crypto.randomUUID(), id, id, passwordHash, now, now, id),
      ])
      if (claimed.meta.changes !== 1) return null
      const signedIn = await instance().api.signInEmail({
        body: { email: input.email, password: input.password },
        headers,
        returnHeaders: true,
      })
      return signedIn.headers
    },

    async replacePassword(userId, password) {
      const context = await instance().$context
      const credential = (await context.internalAdapter.findAccounts(userId)).find(
        (item) => item.providerId === 'credential',
      )
      if (!credential?.password) throw new Error('The account has no password to replace.')
      if (await context.password.verify({ hash: credential.password, password })) return false
      await context.internalAdapter.updatePassword(userId, await context.password.hash(password))
      await context.internalAdapter.updateUser(userId, { mustChangePassword: false })
      return true
    },
  }
}

function createAuth(db: Db, config: AppConfig, mailer: Mailer | undefined) {
  const lockouts = createLockouts(db)
  return betterAuth({
    appName: 'Airkino',
    baseURL: config.appOrigin,
    basePath: '/auth',
    secret: config.authSecret,
    trustedOrigins: [config.appOrigin],
    database: drizzleAdapter(db, { provider: 'sqlite', schema: { user, session, account, verification, passkey } }),
    databaseHooks: {
      user: {
        create: {
          // A member an administrator adds starts with a password the administrator chose.
          async before(data, ctx) {
            if (ctx?.path !== '/admin/create-user') return
            return { data: { ...data, mustChangePassword: true } }
          },
          // Their requests start at once until the administrator turns auto-approval off.
          async after(created, ctx) {
            if (ctx?.path !== '/admin/create-user') return
            await db
              .insert(requestPolicies)
              .values({ userId: created.id, autoApprove: true, updatedAt: Date.now() })
              .onConflictDoNothing()
          },
        },
      },
    },
    user: {
      additionalFields: {
        mustChangePassword: { type: 'boolean', required: false, defaultValue: false, input: false },
        // Changed through PUT /api/me/interface-language, which checks the value.
        interfaceLanguage: { type: 'string', required: false, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      autoSignIn: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
      ...(mailer
        ? {
            async sendResetPassword({ user: recipient, url }) {
              await mailer.send({ to: recipient.email, ...resetPasswordMail(url) })
            },
          }
        : {}),
    },
    // Brute force is stopped per email by the lockout below; the per-isolate memory limiter
    // would only make sign-in flaky on Workers.
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: 'airkino',
      useSecureCookies: true,
      database: { generateId: () => crypto.randomUUID() },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/email') return
        const email = lockoutKey(ctx.body?.email)
        if (email && (await lockouts.isLocked(email, Date.now()))) throw lockedError()
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/admin/set-user-password') {
          // A password an administrator reset is again one the member must replace.
          if (!isAPIError(ctx.context.returned) && typeof ctx.body?.userId === 'string') {
            await db.update(user).set({ mustChangePassword: true }).where(eq(user.id, ctx.body.userId))
          }
          return
        }
        if (ctx.path !== '/sign-in/email') return
        const email = lockoutKey(ctx.body?.email)
        if (!email) return
        const returned = ctx.context.returned
        // The fifth failure still answers "invalid email or password"; the lock refuses the next attempts.
        if (isAPIError(returned)) {
          if (returned.statusCode === 401) await lockouts.recordFailure(email, Date.now())
          return
        }
        await lockouts.clear(email)
      }),
    },
    plugins: [
      admin({ schema: { user: { fields: { banned: 'disabled' } } } }),
      passkeyPlugin({
        rpID: new URL(config.appOrigin).hostname,
        rpName: 'Airkino',
        origin: config.appOrigin,
      }),
    ],
  })
}

function lockedError() {
  return new APIError('TOO_MANY_REQUESTS', {
    code: 'ACCOUNT_LOCKED',
    message: 'Too many failed attempts. Try again in 5 minutes.',
  })
}

function lockoutKey(email: unknown): string | null {
  return typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null
}

function createLockouts(db: Db) {
  return {
    async isLocked(email: string, now: number) {
      const rows = await db
        .select({ lockedUntil: signInLockouts.lockedUntil })
        .from(signInLockouts)
        .where(eq(signInLockouts.email, email))
      const lockedUntil = rows[0]?.lockedUntil
      return Boolean(lockedUntil && lockedUntil.getTime() > now)
    },

    /** Counts a failure; the fifth in a row locks the email. */
    async recordFailure(email: string, now: number) {
      const rows = await db
        .insert(signInLockouts)
        .values({ email, failures: 1, updatedAt: new Date(now) })
        .onConflictDoUpdate({
          target: signInLockouts.email,
          set: { failures: sql`${signInLockouts.failures} + 1`, updatedAt: new Date(now) },
        })
        .returning({ failures: signInLockouts.failures })
      if ((rows[0]?.failures ?? 0) < LOCKOUT_FAILURES) return
      await db
        .update(signInLockouts)
        .set({ failures: 0, lockedUntil: new Date(now + LOCKOUT_MS), updatedAt: new Date(now) })
        .where(eq(signInLockouts.email, email))
    },

    async clear(email: string) {
      await db.delete(signInLockouts).where(eq(signInLockouts.email, email))
    },
  }
}

function resetPasswordMail(url: string) {
  return {
    subject: '重置你的 Airkino 密码 / Reset your Airkino password',
    text: [
      '有人请求重置你在 Airkino 的密码。打开下面的链接设置新密码，链接 30 分钟内有效：',
      url,
      '如果不是你本人操作，忽略这封邮件即可。',
      '',
      'Someone asked to reset your Airkino password. Open the link below to choose a new one. It works for 30 minutes:',
      url,
      'If this was not you, ignore this email.',
    ].join('\n'),
  }
}

function toUser(row: {
  id: string
  name: string
  email: string
  image?: string | null
  role?: string | null
  mustChangePassword?: boolean | null
  interfaceLanguage?: string | null
}): AuthenticatedUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    image: row.image ?? null,
    role: row.role === 'admin' ? 'admin' : 'user',
    mustChangePassword: Boolean(row.mustChangePassword),
    interfaceLanguage: toInterfaceLanguage(row.interfaceLanguage),
  }
}

function toInterfaceLanguage(value: string | null | undefined): InterfaceLanguage | null {
  return INTERFACE_LANGUAGES.find((language) => language === value) ?? null
}
