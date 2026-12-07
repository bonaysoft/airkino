import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encryptConnectorPayload } from '../server/modules/platform/domain/connector-credentials'
import { deriveSecret, validateInstanceSecret } from '../server/modules/platform/domain/instance-secret'

const TABLES = ['downloaders', 'indexers'] as const

const target = process.argv.includes('--remote') ? '--remote' : process.argv.includes('--local') ? '--local' : null
if (!target) fail('Pass --remote (production D1) or --local.')
const persistIndex = process.argv.indexOf('--persist-to')
const location = [target as string, ...(persistIndex > 0 ? ['--persist-to', process.argv[persistIndex + 1]] : [])]

const fromEnvironment = process.env.AIRKINO_SECRET?.trim()
const useStored = process.argv.includes('--stored-secret')
if (Boolean(fromEnvironment) === useStored) {
  fail(
    'Say which instance secret the Worker uses: set AIRKINO_SECRET to the value of its AIRKINO_SECRET, or pass --stored-secret when it has none and keeps its secret in D1.',
  )
}
let instanceSecret = fromEnvironment
if (!instanceSecret) {
  const [stored] = wrangler<{ value: string }>([
    "SELECT value FROM site_settings WHERE key = 'instance_secret' AND deleted_at IS NULL",
  ])
  instanceSecret = stored ? (JSON.parse(stored.value) as string) : undefined
  if (!instanceSecret) fail('D1 keeps no instance secret; the credentials were never read with one.')
}
validateInstanceSecret(instanceSecret)
const secret = await deriveSecret(instanceSecret, 'connector-credentials')

const statements: string[] = []
for (const table of TABLES) {
  const rows = wrangler<{ id: string; plain: string }>([
    `SELECT id, credentials_encrypted AS plain FROM ${table} WHERE credentials_encrypted NOT LIKE 'v1.%'`,
  ])
  for (const row of rows) {
    let value: unknown
    try {
      value = JSON.parse(row.plain)
    } catch {
      fail(`${table} row ${row.id} holds neither sealed credentials nor JSON; nothing was changed.`)
    }
    const sealed = await encryptConnectorPayload(secret, value)
    statements.push(
      `UPDATE ${table} SET credentials_encrypted = ${quote(sealed)} WHERE id = ${quote(row.id)} AND credentials_encrypted = ${quote(row.plain)};`,
    )
  }
}

if (statements.length === 0) {
  console.log('Every downloader and indexer credential is sealed already.')
  process.exit(0)
}
const directory = mkdtempSync(join(tmpdir(), 'airkino-seal-'))
try {
  const file = join(directory, 'seal.sql')
  writeFileSync(file, statements.join('\n'), { mode: 0o600 })
  wrangler([], file)
} finally {
  rmSync(directory, { recursive: true, force: true })
}
console.log(`Sealed the credentials of ${statements.length} downloaders and indexers.`)

function wrangler<T>(command: string[], file?: string): T[] {
  const args = ['exec', 'wrangler', 'd1', 'execute', 'airkino', ...location, '--json']
  args.push(...(file ? ['--file', file] : ['--command', command[0]]))
  const output = execFileSync('pnpm', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  return (JSON.parse(output) as Array<{ results: T[] }>).flatMap((result) => result.results ?? [])
}

function quote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}
