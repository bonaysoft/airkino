import type { Env } from '@server/env'
import { describe, expect, it } from 'vitest'
import { readConfig } from './config'

const validEnv = {
  PUBLIC_APP_ORIGIN: 'https://airkino.example',
  authSecret: 'unit-test-better-auth-secret-0123456789abcdef',
  OIDC_ISSUER: 'https://identity.example/tenant',
} as unknown as Env

describe('readConfig', () => {
  it('reads the account secret, the Agent token issuer, and the resource URL', () => {
    const config = readConfig(validEnv)

    expect(config.authSecret).toBe(validEnv.authSecret)
    expect(config.resourceUrl).toBe('https://airkino.example/api')
    expect(config.agentTokens?.issuer).toBe('https://identity.example/tenant')
    expect(config.agentTokens?.allowedAlgorithms).not.toContain('HS256')
  })

  it('says where to set the site origin while none is known', () => {
    expect(() => readConfig({ ...validEnv, PUBLIC_APP_ORIGIN: undefined } as Env)).toThrow(/Admin › Instance/)
  })

  it('accepts no Agent tokens when no issuer is configured', () => {
    expect(readConfig({ ...validEnv, OIDC_ISSUER: '' } as Env).agentTokens).toBeUndefined()
  })

  it.each([
    ['missing account secret', { authSecret: '' }],
    ['short account secret', { authSecret: 'too-short' }],
    ['insecure non-local issuer', { OIDC_ISSUER: 'http://identity.example' }],
    ['issuer query', { OIDC_ISSUER: 'https://identity.example/tenant?unexpected=true' }],
  ])('fails fast for %s', (_name, override) => {
    expect(() => readConfig({ ...validEnv, ...override } as Env)).toThrow()
  })

  it('preserves an issuer with a significant trailing slash', () => {
    const issuer = 'https://identity.example/tenant/'
    expect(readConfig({ ...validEnv, OIDC_ISSUER: issuer } as Env).agentTokens?.issuer).toBe(issuer)
  })

  it('reads CHARTER_ORIGIN, the test stand-in for Charter, and has none by default', () => {
    expect(readConfig(validEnv as Env).charterOrigin).toBeUndefined()
    expect(readConfig({ ...validEnv, CHARTER_ORIGIN: 'https://charter.airkino.app/' } as Env).charterOrigin).toBe(
      'https://charter.airkino.app',
    )
    expect(() => readConfig({ ...validEnv, CHARTER_ORIGIN: 'https://charter.airkino.app/v1' } as Env)).toThrow(
      'CHARTER_ORIGIN must be an origin without a path, query, or fragment.',
    )
  })

  it('reads AIRMETA_ORIGIN, the test stand-in for AirMeta, and rejects anything but an origin', () => {
    const config = readConfig({ ...validEnv, AIRMETA_ORIGIN: 'https://metadata.airkino.app/' } as Env)
    expect(config.metadataOrigin).toBe('https://metadata.airkino.app')

    expect(() => readConfig({ ...validEnv, AIRMETA_ORIGIN: 'https://metadata.airkino.app/v1/tmdb' } as Env)).toThrow(
      'AIRMETA_ORIGIN must be an origin without a path, query, or fragment.',
    )
    expect(() => readConfig({ ...validEnv, AIRMETA_ORIGIN: 'http://metadata.airkino.app' } as Env)).toThrow(
      'AIRMETA_ORIGIN must use HTTPS except in an explicit local environment.',
    )
  })

  it('leaves AirMeta at its built-in origin when no stand-in is set', () => {
    expect(readConfig(validEnv as Env).metadataOrigin).toBeUndefined()
  })
})
