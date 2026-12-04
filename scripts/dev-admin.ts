// Keeps one fixed administrator in the local dev D1, so a local sign-in never changes:
//   pnpm dev:admin        (also runs before `pnpm dev`)
// The email and password are LOCAL_TEST_EMAIL and LOCAL_TEST_PASSWORD from .dev.vars. Each run
// creates the user when it is missing, or makes it an active administrator again and resets its
// password and any sign-in lockout. Local only: it never touches a remote database.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hashPassword } from 'better-auth/crypto'

const email = process.env.LOCAL_TEST_EMAIL?.trim().toLowerCase()
const password = process.env.LOCAL_TEST_PASSWORD
if (!email || !password) {
  console.log('dev:admin skipped: set LOCAL_TEST_EMAIL and LOCAL_TEST_PASSWORD in .dev.vars to keep a local administrator.')
  process.exit(0)
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const now = Date.now()
const seconds = Math.floor(now / 1000)
const userId = `(SELECT id FROM users WHERE email = ${quote(email)})`
const statements = [
  `INSERT INTO users (id, name, email, email_verified, role, disabled, must_change_password, created_at, updated_at)
   SELECT ${quote(crypto.randomUUID())}, 'Local Admin', ${quote(email)}, 1, 'admin', 0, 0, ${seconds}, ${seconds}
   WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = ${quote(email)});`,
  `UPDATE users SET role = 'admin', disabled = 0, removed_at = NULL, must_change_password = 0 WHERE email = ${quote(email)};`,
  `DELETE FROM accounts WHERE provider_id = 'credential' AND user_id = ${userId};`,
  `INSERT INTO accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
   VALUES (${quote(crypto.randomUUID())}, ${userId}, 'credential', ${userId}, ${quote(await hashPassword(password))}, ${now}, ${now});`,
  `DELETE FROM sign_in_lockouts WHERE email = ${quote(email)};`,
]

const directory = mkdtempSync(join(tmpdir(), 'airkino-dev-admin-'))
try {
  const file = join(directory, 'dev-admin.sql')
  writeFileSync(file, statements.join('\n'), { mode: 0o600 })
  execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', 'airkino', '--local', '--file', file], {
    stdio: ['ignore', 'ignore', 'inherit'],
  })
} finally {
  rmSync(directory, { recursive: true, force: true })
}
console.log(`Local administrator ready: ${email} (password from LOCAL_TEST_PASSWORD).`)
