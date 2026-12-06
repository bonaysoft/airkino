// One-time move from the old per-purpose secrets to the instance secret (AIRKINO_SECRET, or one
// generated and kept in D1). Every value sealed with the old CONNECTOR_CREDENTIALS_SECRET is
// opened and sealed again with the secret derived from the instance secret.
//
//   OLD_CONNECTOR_CREDENTIALS_SECRET=... pnpm secrets:rekey --remote --stored-secret
//   OLD_CONNECTOR_CREDENTIALS_SECRET=... AIRKINO_SECRET=... pnpm secrets:rekey --remote
//
// --stored-secret seals with the secret kept in site_settings (created if missing), for a
// Worker without AIRKINO_SECRET; with AIRKINO_SECRET, pass the value the Worker secret holds.
// Run it after `pnpm db:migrate:remote`, as soon as the new Worker is deployed. Sessions are
// signed with a new secret too, so everyone signs in again.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decryptConnectorPayload, encryptConnectorPayload } from '../server/domain/connector-credentials'
import { deriveSecret, generateInstanceSecret, validateInstanceSecret } from '../server/domain/instance-secret'

/** Every column sealed with the connector credentials secret. */
const SEALED_COLUMNS = [
  ['connectors', 'credentials_encrypted'],
  ['connector_login_attempts', 'state_encrypted'],
  ['music_download_keys', 'resource_encrypted'],
  ['storages', 'credentials_encrypted'],
  // Every secret site setting: the Trakt app, the translation key, the cloud registration key.
  ['site_settings', 'value_encrypted'],
  // The keys and accounts of the outside sources on Admin › Metadata.
  ['metadata_sources', 'credentials_encrypted'],
  ['notification_channels', 'secrets_encrypted'],
] as const

const target = process.argv.includes('--remote') ? '--remote' : process.argv.includes('--local') ? '--local' : null
if (!target) fail('Pass --remote (production D1) or --local.')
const persistIndex = process.argv.indexOf('--persist-to')
const location = [target as string, ...(persistIndex > 0 ? ['--persist-to', process.argv[persistIndex + 1]] : [])]

const oldSecret = process.env.OLD_CONNECTOR_CREDENTIALS_SECRET?.trim()
if (!oldSecret) fail('Set OLD_CONNECTOR_CREDENTIALS_SECRET to the secret the values are sealed with now.')

const statements: string[] = []
// The Worker reads AIRKINO_SECRET when it is set and the stored secret otherwise; the script must
// seal with the same one, so the operator says which (a Worker secret cannot be read back).
const fromEnvironment = process.env.AIRKINO_SECRET?.trim()
const useStored = process.argv.includes('--stored-secret')
if (Boolean(fromEnvironment) === useStored) {
  fail(
    'Say which instance secret the Worker uses: set AIRKINO_SECRET to the value of its AIRKINO_SECRET, or pass --stored-secret when it has none and keeps its secret in D1.',
  )
}
let instanceSecret = fromEnvironment
if (!instanceSecret) {
  // The Worker may create the secret at any moment; keep whichever row lands first.
  wrangler([
    `INSERT INTO site_settings (key, value, created_at, updated_at) VALUES ('instance_secret', ${quote(JSON.stringify(generateInstanceSecret()))}, ${Date.now()}, ${Date.now()}) ON CONFLICT(key) DO NOTHING`,
  ])
  const [stored] = wrangler<{ value: string }>([
    "SELECT value FROM site_settings WHERE key = 'instance_secret' AND deleted_at IS NULL",
  ])
  instanceSecret = stored ? (JSON.parse(stored.value) as string) : undefined
  if (!instanceSecret) fail('The stored instance secret could not be read.')
}
validateInstanceSecret(instanceSecret)
const newSecret = await deriveSecret(instanceSecret, 'connector-credentials')

let resealed = 0
for (const [table, column] of SEALED_COLUMNS) {
  const rows = wrangler<{ rid: number; sealed: string }>([
    `SELECT rowid AS rid, ${column} AS sealed FROM ${table} WHERE ${column} IS NOT NULL`,
  ])
  for (const row of rows) {
    let value: unknown
    try {
      value = await decryptConnectorPayload(oldSecret as string, row.sealed)
    } catch {
      fail(`${table}.${column} row ${row.rid} does not open with OLD_CONNECTOR_CREDENTIALS_SECRET; nothing was changed.`)
    }
    const next = await encryptConnectorPayload(newSecret, value)
    // Only a value still as read is replaced, so a row the Worker rewrote meanwhile is left alone.
    statements.push(
      `UPDATE ${table} SET ${column} = ${quote(next)} WHERE rowid = ${row.rid} AND ${column} = ${quote(row.sealed)};`,
    )
    resealed += 1
  }
}

if (statements.length === 0) {
  console.log('Nothing is sealed yet; there is nothing to move.')
  process.exit(0)
}
const directory = mkdtempSync(join(tmpdir(), 'airkino-rekey-'))
try {
  const file = join(directory, 'rekey.sql')
  writeFileSync(file, statements.join('\n'), { mode: 0o600 })
  wrangler([], file)
} finally {
  rmSync(directory, { recursive: true, force: true })
}
console.log(`Sealed ${resealed} values again with the secret derived from the instance secret.`)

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
