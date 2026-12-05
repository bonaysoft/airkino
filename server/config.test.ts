import type { Env } from '@server/env'
import { describe, expect, it } from 'vitest'
import { readConfig } from './config'

const validEnv = {
  PUBLIC_APP_ORIGIN: 'https://airkino.example',
  authSecret: 'unit-test-better-auth-secret-0123456789abcdef',
} as unknown as Env

describe('readConfig', () => {
  it('reads the account secret and the resource URL', () => {
    const config = readConfig(validEnv)

    expect(config.authSecret).toBe(validEnv.authSecret)
    expect(config.resourceUrl).toBe('https://airkino.example/api')
  })

  it('says where to set the site origin while none is known', () => {
    expect(() => readConfig({ ...validEnv, PUBLIC_APP_ORIGIN: undefined } as Env)).toThrow(/Admin › Instance/)
  })

  it.each([
    ['missing account secret', { authSecret: '' }],
    ['short account secret', { authSecret: 'too-short' }],
  ])('fails fast for %s', (_name, override) => {
    expect(() => readConfig({ ...validEnv, ...override } as Env)).toThrow()
  })

  it('reads CLOUD_ORIGIN, the test stand-in for the cloud, and has none by default', () => {
    expect(readConfig(validEnv as Env).cloudOrigin).toBeUndefined()
    expect(readConfig({ ...validEnv, CLOUD_ORIGIN: 'https://cloud.airkino.app/' } as Env).cloudOrigin).toBe(
      'https://cloud.airkino.app',
    )
    expect(() => readConfig({ ...validEnv, CLOUD_ORIGIN: 'https://cloud.airkino.app/v1' } as Env)).toThrow(
      'CLOUD_ORIGIN must be an origin without a path, query, or fragment.',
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

  it('caches the AirMeta listing unless AIRMETA_LISTING_CACHE is off', () => {
    expect(readConfig(validEnv as Env).metadataListingCache).toBeUndefined()
    expect(readConfig({ ...validEnv, AIRMETA_LISTING_CACHE: 'on' } as Env).metadataListingCache).toBeUndefined()
    expect(readConfig({ ...validEnv, AIRMETA_LISTING_CACHE: ' off ' } as Env).metadataListingCache).toBe(false)
  })
})
