import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { decideUpgrade, isWorkflowPermissionError, parseSemver } from './auto-upgrade.mjs'

describe('parseSemver', () => {
  it('parses tags with or without a v prefix', () => {
    assert.deepEqual(parseSemver('v1.2.3'), { major: 1, minor: 2, patch: 3 })
    assert.deepEqual(parseSemver('1.2.3'), { major: 1, minor: 2, patch: 3 })
    assert.equal(parseSemver('invalid'), null)
  })
})

describe('decideUpgrade', () => {
  it('returns noop when target is equal or older', () => {
    assert.deepEqual(decideUpgrade({ currentVersion: '1.2.0', targetVersion: 'v1.2.0' }), {
      action: 'noop',
      reason: 'up-to-date',
    })
    assert.deepEqual(decideUpgrade({ currentVersion: '1.2.0', targetVersion: 'v1.1.9' }), {
      action: 'noop',
      reason: 'up-to-date',
    })
  })

  it('upgrades patch and minor versions automatically', () => {
    assert.deepEqual(decideUpgrade({ currentVersion: '1.0.0', targetVersion: 'v1.0.1' }), {
      action: 'upgrade',
      level: 'patch',
    })
    assert.deepEqual(decideUpgrade({ currentVersion: '1.0.1', targetVersion: 'v1.1.0' }), {
      action: 'upgrade',
      level: 'minor',
    })
  })

  it('skips major upgrades unless opted in', () => {
    assert.deepEqual(decideUpgrade({ currentVersion: '1.4.2', targetVersion: 'v2.0.0' }), {
      action: 'skip-major',
      reason: 'major-upgrade-requires-opt-in',
    })
    assert.deepEqual(decideUpgrade({ currentVersion: '1.4.2', targetVersion: 'v2.0.0', allowMajor: true }), {
      action: 'upgrade',
      level: 'major',
    })
  })
})

describe('isWorkflowPermissionError', () => {
  it('detects GitHub workflow push rejections', () => {
    assert.equal(
      isWorkflowPermissionError(
        'remote: ! [remote rejected] HEAD -> main (refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission)',
      ),
      true,
    )
    assert.equal(isWorkflowPermissionError('fatal: could not read Username'), false)
  })
})
