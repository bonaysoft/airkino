import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openapiDocument } from '../server/openapi/openapi'

const config = { resourceUrl: 'https://airkino.example.test/api' }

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
