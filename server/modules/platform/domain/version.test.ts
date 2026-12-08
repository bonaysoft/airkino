import { describe, expect, it } from 'vitest'
import { isNewerVersion, normalizeVersion, parseSemver } from './version'

describe('version domain rules', () => {
  it('normalizes leading v and surrounding whitespace without stripping inner v', () => {
    expect(normalizeVersion(' v1.2.3 ')).toBe('1.2.3')
    expect(normalizeVersion('V2.0.0')).toBe('2.0.0')
    expect(normalizeVersion('1.0.0-dev')).toBe('1.0.0-dev')
  })

  it('parses semantic versions with optional v prefix, whitespace, and prerelease suffix', () => {
    expect(parseSemver(' 1.2.3 ')).toEqual([1, 2, 3])
    expect(parseSemver('v10.20.30')).toEqual([10, 20, 30])
    expect(parseSemver('v1.2.3-beta.1')).toEqual([1, 2, 3])
    expect(parseSemver('1.2.3+build.4')).toEqual([1, 2, 3])
    expect(parseSemver('not-a-version')).toBeNull()
    expect(parseSemver('1.2')).toBeNull()
    expect(parseSemver('1.2.3.4')).toBeNull()
  })

  it('detects when a latest version is newer across major, minor, and patch', () => {
    expect(isNewerVersion('1.0.0', '2.0.0')).toBe(true)
    expect(isNewerVersion('1.0.0', '1.1.0')).toBe(true)
    expect(isNewerVersion('1.0.0', '1.0.1')).toBe(true)
    expect(isNewerVersion('v1.0.0', 'v1.0.1')).toBe(true)

    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false)
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(false)
    expect(isNewerVersion('1.2.0', '1.1.9')).toBe(false)
    expect(isNewerVersion('1.0.2', '1.0.1')).toBe(false)

    expect(isNewerVersion('invalid', '1.0.0')).toBe(false)
    expect(isNewerVersion('1.0.0', 'invalid')).toBe(false)
  })
})
