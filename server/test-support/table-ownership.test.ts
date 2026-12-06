import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import * as schema from '@server/db/schema'
import type { IConfiguration } from 'dependency-cruiser'
import { getTableName, isTable } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

/**
 * Which module owns each table (ADR 0025, decision 8; ADR 0024's own tables). A repo writes only
 * its own module's tables, and reads only those and the tables of the modules its module uses.
 * The `jf_` tables are the library's until shelf is cut from it (RF20).
 */
const OWNERS: Record<string, string> = {
  site_settings: 'platform',
  jobs: 'platform',
  leases: 'platform',
  users: 'identity',
  sessions: 'identity',
  accounts: 'identity',
  verifications: 'identity',
  passkeys: 'identity',
  sign_in_lockouts: 'identity',
  app_passwords: 'identity',
  app_password_sessions: 'identity',
  user_settings: 'identity',
  notification_channels: 'notifications',
  notification_deliveries: 'notifications',
  metadata_sources: 'metadata',
  storages: 'storage',
  unidentified_files: 'library',
  fetched_subtitles: 'library',
  subtitle_searches: 'library',
  book_annotations: 'library',
  song_matches: 'library',
  jf_libraries: 'library',
  jf_media_items: 'library',
  jf_media_item_external_ids: 'library',
  jf_media_files: 'library',
  jf_media_subtitles: 'library',
  jf_plugins: 'library',
  jf_user_playback: 'library',
  jf_playback_history: 'library',
  jf_user_preferences: 'library',
  jf_custom_lists: 'library',
  jf_custom_list_items: 'library',
  indexers: 'acquisition',
  indexer_checks: 'acquisition',
  music_sources: 'acquisition',
  music_source_availability: 'acquisition',
  release_searches: 'acquisition',
  downloaders: 'acquisition',
  downloader_nodes: 'acquisition',
  downloader_join_codes: 'acquisition',
  downloads: 'acquisition',
  download_uploads: 'acquisition',
  hosted_download_usage: 'acquisition',
  requests: 'requests',
  subscriptions: 'subscriptions',
  subscription_items: 'subscriptions',
  connectors: 'subscriptions',
  connector_login_attempts: 'subscriptions',
}

/**
 * Today's breaches, each `<repo> <read|write> <table>` with the task that removes it. The test
 * fails when one no longer occurs, so the list only shrinks.
 */
const ALLOWED: Record<string, string> = {
  'library/repos/item-cards.ts read requests': 'RF21',
  'acquisition/repos/downloads.ts read requests': 'RF19',
  'identity/repos/members.ts read jf_custom_lists': 'RF20',
  'identity/repos/members.ts read jf_media_items': 'RF20',
  'identity/repos/members.ts read jf_playback_history': 'RF20',
  'identity/repos/members.ts read jf_user_playback': 'RF20',
  'identity/repos/members.ts read jf_user_preferences': 'RF20',
  'identity/repos/members.ts write jf_custom_lists': 'RF20',
  'identity/repos/members.ts write jf_playback_history': 'RF20',
  'identity/repos/members.ts write jf_user_playback': 'RF20',
  'identity/repos/members.ts write jf_user_preferences': 'RF20',
}

const root = path.join(import.meta.dirname, '..')
const modulesDir = path.join(root, 'modules')
const MODULES = readdirSync(modulesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)

/** The modules each module uses, as dependency-cruiser enforces them: every module its rule does not forbid. */
function usesOf(): Record<string, string[]> {
  const config = createRequire(import.meta.url)('../../.dependency-cruiser.cjs') as IConfiguration
  return Object.fromEntries(
    MODULES.map((name) => {
      const rule = config.forbidden?.find((candidate) => candidate.name === `module-${name}-uses-only-its-modules`)
      const forbidden =
        /\(([^)]*)\)/u.exec([rule && 'to' in rule ? (rule.to.path ?? '') : ''].flat().join(''))?.[1]?.split('|') ?? []
      return [name, MODULES.filter((other) => other !== name && !forbidden.includes(other))]
    }),
  )
}

/** Each schema export that is a table, by its name in code, with its name in SQL. */
const TABLES = new Map<string, string>(
  Object.entries(schema).flatMap(([name, value]) => (isTable(value) ? [[name, getTableName(value)] as const] : [])),
)

/** What a repo file reads and writes, by SQL table name. */
function accessOf(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/^\s*\/\/.*$/gmu, '')
  const reads = new Set<string>()
  const writes = new Set<string>()
  for (const match of code.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+'@server\/db\/schema'/gu)) {
    if (match[1]) continue
    for (const spec of (match[2] ?? '').split(',')) {
      const [name, typeOnly] = [spec.replace(/^\s*type\s+/u, '').trim(), /^\s*type\s/u.test(spec)]
      const table = TABLES.get(name.split(/\s+as\s+/u)[0] ?? '')
      if (table && !typeOnly) reads.add(table)
    }
  }
  for (const match of code.matchAll(/\.(insert|update|delete)\(\s*(\w+)\s*\)/gu)) {
    const table = TABLES.get(match[2] ?? '')
    if (table) writes.add(table)
  }
  for (const table of TABLES.values()) {
    const named = `[\`"]?${table}\\b`
    if (new RegExp(`\\b(INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+${named}`, 'u').test(code)) writes.add(table)
    if (new RegExp(`\\b(FROM|JOIN)\\s+${named}`, 'u').test(code)) reads.add(table)
  }
  for (const table of writes) reads.add(table)
  return { reads, writes }
}

function repoFiles() {
  return MODULES.flatMap((module) => {
    const dir = path.join(modulesDir, module, 'repos')
    let names: string[] = []
    try {
      names = readdirSync(dir)
    } catch {
      return []
    }
    return names
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .map((name) => ({ module, file: `${module}/repos/${name}`, source: readFileSync(path.join(dir, name), 'utf8') }))
  })
}

function breaches() {
  const uses = usesOf()
  const found: string[] = []
  for (const { module, file, source } of repoFiles()) {
    const { reads, writes } = accessOf(source)
    for (const table of reads) {
      const owner = OWNERS[table]
      if (owner !== module && !uses[module]?.includes(owner ?? '')) found.push(`${file} read ${table}`)
    }
    for (const table of writes) {
      if (OWNERS[table] !== module) found.push(`${file} write ${table}`)
    }
  }
  return found.sort()
}

describe('table ownership (ADR 0025, decision 8)', () => {
  it('knows the owner of every table in the schema', () => {
    expect([...TABLES.values()].filter((table) => !OWNERS[table]).sort()).toEqual([])
    expect(Object.keys(OWNERS).filter((table) => ![...TABLES.values()].includes(table))).toEqual([])
    for (const owner of new Set(Object.values(OWNERS))) expect(MODULES).toContain(owner)
  })

  it('lets a repo read only the tables of its module and the modules it uses, and write only its own', () => {
    expect(breaches().filter((breach) => !(breach in ALLOWED))).toEqual([])
  })

  it('allows only breaches that still occur, so the list only shrinks', () => {
    const occurring = new Set(breaches())
    expect(Object.keys(ALLOWED).filter((breach) => !occurring.has(breach))).toEqual([])
  })

  it('finds reads and writes through imports, drizzle and raw SQL', () => {
    const { reads, writes } = accessOf(`
      import { downloads, type DownloadRow } from '@server/db/schema'
      import type { requests } from '@server/db/schema'
      // FROM storages in a comment is not a read
      db.update(downloads)
      env.DB.prepare('INSERT INTO jobs (id) SELECT id FROM leases')
    `)
    expect([...reads].sort()).toEqual(['downloads', 'jobs', 'leases'])
    expect([...writes].sort()).toEqual(['downloads', 'jobs'])
  })
})
