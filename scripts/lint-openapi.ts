import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import type { AppConfig } from '../server/config'
import { openapiDocument } from '../server/http/openapi'

const config: AppConfig = {
  appOrigin: 'https://airkino.example.test',
  resourceUrl: 'https://airkino.example.test/api',
  oidc: {
    issuer: 'https://identity.example.test',
    clientId: 'airkino-openapi-lint',
    tokenEndpointAuthMethod: 'none',
    redirectUri: 'https://airkino.example.test/auth/callback',
    allowedAlgorithms: ['ES256'],
    adminSubjects: new Set(),
    legacyBindings: new Map(),
  },
}

const directory = mkdtempSync(join(tmpdir(), 'airkino-openapi-'))
const documentPath = join(directory, 'openapi.json')
try {
  writeFileSync(documentPath, JSON.stringify(openapiDocument(config)))
  const result = spawnSync('redocly', ['lint', documentPath, '--extends', 'recommended-strict'], {
    stdio: 'inherit',
    env: process.env,
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exitCode = result.status ?? 1
} finally {
  rmSync(directory, { recursive: true })
}
