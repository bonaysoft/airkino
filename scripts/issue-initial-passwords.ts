// Gives every account from the external-OIDC era an initial password (ADR 0001 → Better Auth).
//   pnpm accounts:issue-passwords --remote          production D1
//   pnpm accounts:issue-passwords --local [--persist-to <dir>]
// Prints each user's email and initial password once; hand them out privately. Each user must
// replace it at their first sign-in. Users who already have a password are left alone.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initialPasswords, type PasswordlessUser } from './initial-passwords'

const target = process.argv.includes('--remote') ? '--remote' : process.argv.includes('--local') ? '--local' : null
if (!target) {
  console.error('Pass --remote (production D1) or --local.')
  process.exit(1)
}
const persistIndex = process.argv.indexOf('--persist-to')
const location = [target, ...(persistIndex > 0 ? ['--persist-to', process.argv[persistIndex + 1]] : [])]

const users = wrangler<PasswordlessUser>([
  '--command',
  "SELECT id, name, email FROM users WHERE disabled = 0 AND id NOT IN (SELECT user_id FROM accounts WHERE provider_id = 'credential') ORDER BY created_at",
])
if (users.length === 0) {
  console.log('Every user already has a password.')
  process.exit(0)
}

const { statements, issued } = await initialPasswords(users)
const directory = mkdtempSync(join(tmpdir(), 'airkino-passwords-'))
try {
  const file = join(directory, 'initial-passwords.sql')
  writeFileSync(file, statements.join('\n'), { mode: 0o600 })
  wrangler(['--file', file])
} finally {
  rmSync(directory, { recursive: true, force: true })
}
console.log('Initial passwords (shown once; each user must replace theirs at first sign-in):')
for (const user of issued) console.log(`${user.email}\t${user.password}\t${user.name}`)

function wrangler<T>(args: string[]): T[] {
  const output = execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', 'airkino', ...location, '--json', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  return (JSON.parse(output) as Array<{ results: T[] }>).flatMap((result) => result.results)
}
