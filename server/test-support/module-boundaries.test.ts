import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { cruise, type IConfiguration } from 'dependency-cruiser'
import { describe, expect, it } from 'vitest'

const config = createRequire(import.meta.url)('../../.dependency-cruiser.cjs') as IConfiguration

/**
 * The fixtures are a small server laid out like the real one, with one file per way of breaking
 * the module rules, so `pnpm lint:arch` is known to fail when the real server breaks one.
 */
async function violations() {
  const result = await cruise(
    ['server'],
    {
      baseDir: path.join(import.meta.dirname, 'module-boundaries'),
      ruleSet: { forbidden: config.forbidden },
      validate: true,
      tsPreCompilationDeps: true,
    },
    { extensions: ['.ts'] },
  )
  if (typeof result.output === 'string') throw new Error('dependency-cruiser returned text, not a result.')
  return result.output.summary.violations.map(
    (violation) => `${violation.rule.name}: ${violation.from} → ${violation.to}`,
  )
}

describe('module boundaries (ADR 0024, ADR 0025)', () => {
  it('fails each way of going around a module, and nothing else', async () => {
    expect((await violations()).sort()).toEqual([
      'discovery-keeps-no-tables: server/modules/discovery/http/reads-table.ts → server/db/schema.ts',
      'drizzle-only-in-repos: server/modules/discovery/http/reads-table.ts → server/db/schema.ts',
      'module-library-uses-notifications-until-RF19: server/modules/library/usecases/new-notice.ts → server/modules/notifications/index.ts',
      'module-platform-uses-only-its-modules: server/modules/platform/usecases/depends-on-later-module.ts → server/modules/identity/index.ts',
      'module-storage-uses-only-its-modules: server/modules/storage/usecases/reads-sibling.ts → server/modules/metadata/index.ts',
      'module-usecases-no-infrastructure: server/modules/identity/usecases/reaches-repo.ts → server/modules/identity/repos/members.ts',
      'module-wiring-only-from-composition: server/job-handlers.ts → server/modules/identity/wiring.ts',
      'modules-meet-only-through-index: server/modules/identity/usecases/bypasses-index.ts → server/modules/platform/usecases/settings.ts',
      'modules-not-into-entry: server/modules/identity/usecases/reaches-entry.ts → server/app.ts',
      'modules-only-through-index: server/worker.ts → server/modules/identity/usecases/members.ts',
      'nothing-outside-modules-is-imported: server/app.ts → server/helpers/leaf.ts',
      'server-code-in-modules: server/helpers/outside.ts → server/modules/identity/index.ts',
    ])
  })

  it('allows an import the uses graph forbids only while the named file still makes it', () => {
    const root = path.join(import.meta.dirname, '../..')
    const exceptions = (config.forbidden ?? []).flatMap((rule) => {
      const match = /^module-([a-z]+)-uses-([a-z]+)-until-(RF\d+)$/u.exec(rule.name ?? '')
      if (!match) return []
      const files = [rule.from.pathNot ?? []].flat() as string[]
      return files.map((file) => ({ to: match[2], file: file.replace(/^\^|\$$/gu, '').replaceAll('\\.', '.') }))
    })
    for (const { to, file } of exceptions) {
      expect(readFileSync(path.join(root, file), 'utf8'), file).toContain(`@server/modules/${to}'`)
    }
  })
})
