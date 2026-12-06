import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readD1Migrations } from '@cloudflare/vitest-pool-workers'
import { getPlatformProxy } from 'wrangler'

const appPort = await availablePort()
// Where specs serve what stands in for outside services (indexer, storage, TMDB).
const outsidePort = await availablePort()
// Where the hosted-download spec serves the cloud test double.
const cloudPort = await availablePort()
const persistPath = mkdtempSync(join(tmpdir(), 'airkino-e2e-'))
const appOrigin = `http://localhost:${appPort}`
const cloudflareEnv = `e2e-${process.pid}-${Date.now()}`
const devVarsPath = join(process.cwd(), `.dev.vars.${cloudflareEnv}`)
const e2eVars = {
  PUBLIC_APP_ORIGIN: appOrigin,
  AIRKINO_SECRET: 'e2e-instance-secret-at-least-32-characters',
  // The specs stand AirMeta (/v1/providers, /v1/tmdb/...) in on the outside port.
  AIRMETA_ORIGIN: `http://outside.localtest.me:${outsidePort}`,
  // Each spec stands AirMeta in for itself, so its providers count from the spec's first read,
  // whatever listing the spec before it left.
  AIRMETA_LISTING_CACHE: 'off',
  CLOUD_ORIGIN: `http://localhost:${cloudPort}`,
}

try {
  writeFileSync(
    devVarsPath,
    `${Object.entries(e2eVars)
      .map(([name, value]) => `${name}=${value}`)
      .join('\n')}\n`,
    { flag: 'wx', mode: 0o600 },
  )
  await prepareDatabase()
  const exitCode = await run('pnpm', ['exec', 'playwright', 'test', ...process.argv.slice(2)], {
    ...process.env,
    E2E_APP_PORT: String(appPort),
    E2E_OUTSIDE_PORT: String(outsidePort),
    E2E_CLOUD_PORT: String(cloudPort),
    E2E_PERSIST: persistPath,
    CLOUDFLARE_ENV: cloudflareEnv,
    ...e2eVars,
  })
  process.exitCode = exitCode
} finally {
  rmSync(devVarsPath, { force: true })
  rmSync(persistPath, { recursive: true, force: true })
}

// The production migrations, applied in one workerd instance where `wrangler d1 migrations
// apply` starts one per file (about 30s on a CI runner). They are recorded in d1_migrations
// as wrangler records them, at the path vite dev reads (E2E_PERSIST/v3).
async function prepareDatabase() {
  const migrations = await readD1Migrations(join(process.cwd(), 'migrations'))
  const proxy = await getPlatformProxy({
    configPath: 'wrangler.toml',
    persist: { path: join(persistPath, 'v3') },
    envFiles: [],
    remoteBindings: false,
  })
  try {
    const db = proxy.env.DB
    await db
      .prepare(
        'CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)',
      )
      .run()
    for (const migration of migrations) {
      await db.batch([
        ...migration.queries.map((query) => db.prepare(query)),
        db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(migration.name),
      ])
    }
    await db
      .prepare(
        "INSERT INTO site_settings (key, value, created_at, updated_at) VALUES ('music_auto_tagging', 'true', 0, 0)",
      )
      .run()
  } finally {
    await proxy.dispose()
  }
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('Could not allocate an E2E port.'))
        return
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)))
    })
  })
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (signal) reject(new Error(`Playwright was terminated by ${signal}.`))
      else resolve(code ?? 1)
    })
  })
}
