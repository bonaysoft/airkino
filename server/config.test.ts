import type { Env } from '@server/env'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readConfig, readStremioLiveStreamLimit } from './config'

const validEnv = {
  PUBLIC_APP_ORIGIN: 'https://airkino.example',
  BETTER_AUTH_SECRET: 'unit-test-better-auth-secret-0123456789abcdef',
  OIDC_ISSUER: 'https://identity.example/tenant',
} as unknown as Env

describe('readConfig', () => {
  it('reads the account secret, the Agent token issuer, and the resource URL', () => {
    const config = readConfig(validEnv)

    expect(config.authSecret).toBe(validEnv.BETTER_AUTH_SECRET)
    expect(config.resourceUrl).toBe('https://airkino.example/api')
    expect(config.agentTokens?.issuer).toBe('https://identity.example/tenant')
    expect(config.agentTokens?.allowedAlgorithms).not.toContain('HS256')
    expect(config.mail).toBeUndefined()
  })

  it('accepts no Agent tokens when no issuer is configured', () => {
    expect(readConfig({ ...validEnv, OIDC_ISSUER: '' } as Env).agentTokens).toBeUndefined()
  })

  it('reads the mail sender only as a complete pair', () => {
    expect(readConfig({ ...validEnv, RESEND_API_KEY: 're_key', MAIL_FROM: 'Airkino <a@b.test>' } as Env).mail).toEqual({
      resendApiKey: 're_key',
      from: 'Airkino <a@b.test>',
    })
    expect(() => readConfig({ ...validEnv, RESEND_API_KEY: 're_key' } as Env)).toThrow(/together/)
  })

  it.each([
    ['missing account secret', { BETTER_AUTH_SECRET: '' }],
    ['short account secret', { BETTER_AUTH_SECRET: 'too-short' }],
    ['insecure non-local issuer', { OIDC_ISSUER: 'http://identity.example' }],
    ['issuer query', { OIDC_ISSUER: 'https://identity.example/tenant?unexpected=true' }],
  ])('fails fast for %s', (_name, override) => {
    expect(() => readConfig({ ...validEnv, ...override } as Env)).toThrow()
  })

  it('preserves an issuer with a significant trailing slash', () => {
    const issuer = 'https://identity.example/tenant/'
    expect(readConfig({ ...validEnv, OIDC_ISSUER: issuer } as Env).agentTokens?.issuer).toBe(issuer)
  })

  it('reads AIRKINO_CLOUD_METADATA_URL as the cloud origin and rejects anything but an origin', () => {
    const config = readConfig({ ...validEnv, AIRKINO_CLOUD_METADATA_URL: 'https://metadata.airkino.app/' } as Env)
    expect(config.metadataCloud).toEqual({ origin: 'https://metadata.airkino.app' })

    expect(() =>
      readConfig({ ...validEnv, AIRKINO_CLOUD_METADATA_URL: 'https://metadata.airkino.app/v1/tmdb' } as Env),
    ).toThrow('AIRKINO_CLOUD_METADATA_URL must be an origin without a path, query, or fragment.')
    expect(() => readConfig({ ...validEnv, AIRKINO_CLOUD_METADATA_URL: 'http://metadata.airkino.app' } as Env)).toThrow(
      'AIRKINO_CLOUD_METADATA_URL must use HTTPS except in an explicit local environment.',
    )
  })

  it('has no metadata cloud when no cloud variable is set', () => {
    expect(readConfig(validEnv as Env).metadataCloud).toEqual({})
  })
})

describe('readConfig with the deprecated TMDB mirror variables', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  async function freshReadConfig() {
    vi.resetModules()
    return (await import('./config')).readConfig
  }

  it.each([
    'AIRKINO_CLOUD_TMDB_BASE_URL',
    'ZME_CLOUD_TMDB_BASE_URL',
  ] as const)('still reads %s as a TMDB-only mirror and logs a deprecation once', async (name) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const read = await freshReadConfig()
    const config = read({ ...validEnv, [name]: 'https://cloud.example/tmdb/3/' } as Env)
    expect(config.metadataCloud).toEqual({ legacyTmdbBaseUrl: 'https://cloud.example/tmdb/3' })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toBe(
      `${name} is deprecated and will stop being read in the next release; set AIRKINO_CLOUD_METADATA_URL to the cloud origin instead.`,
    )

    read({ ...validEnv, [name]: 'https://cloud.example/tmdb/3/' } as Env)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('prefers AIRKINO_CLOUD_METADATA_URL and ignores the deprecated variables without a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const read = await freshReadConfig()
    const config = read({
      ...validEnv,
      AIRKINO_CLOUD_METADATA_URL: 'https://metadata.example',
      AIRKINO_CLOUD_TMDB_BASE_URL: 'https://new.example/tmdb/3',
      ZME_CLOUD_TMDB_BASE_URL: 'https://old.example/tmdb/3',
    } as Env)
    expect(config.metadataCloud).toEqual({ origin: 'https://metadata.example' })
    expect(warn).not.toHaveBeenCalled()
  })

  it('prefers AIRKINO_CLOUD_TMDB_BASE_URL over ZME_CLOUD_TMDB_BASE_URL', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const read = await freshReadConfig()
    const config = read({
      ...validEnv,
      AIRKINO_CLOUD_TMDB_BASE_URL: 'https://new.example/tmdb/3',
      ZME_CLOUD_TMDB_BASE_URL: 'https://old.example/tmdb/3',
    } as Env)
    expect(config.metadataCloud).toEqual({ legacyTmdbBaseUrl: 'https://new.example/tmdb/3' })
  })

  it('validates a deprecated variable under its own name', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const read = await freshReadConfig()
    expect(() => read({ ...validEnv, ZME_CLOUD_TMDB_BASE_URL: 'http://old.example/tmdb/3' } as Env)).toThrow(
      'ZME_CLOUD_TMDB_BASE_URL must use HTTPS except in an explicit local environment.',
    )
    expect(() =>
      read({ ...validEnv, AIRKINO_CLOUD_TMDB_BASE_URL: 'https://cloud.airkino.app/tmdb/3?token=bad' } as Env),
    ).toThrow('AIRKINO_CLOUD_TMDB_BASE_URL must not contain credentials, a query, or a fragment.')
  })
})

describe('readStremioLiveStreamLimit', () => {
  it('is 2 unless the server configures a positive whole number', () => {
    expect(readStremioLiveStreamLimit({})).toBe(2)
    expect(readStremioLiveStreamLimit({ STREMIO_LIVE_STREAM_LIMIT: ' ' })).toBe(2)
    expect(readStremioLiveStreamLimit({ STREMIO_LIVE_STREAM_LIMIT: '5' })).toBe(5)
    expect(() => readStremioLiveStreamLimit({ STREMIO_LIVE_STREAM_LIMIT: '0' })).toThrow(/positive integer/)
    expect(() => readStremioLiveStreamLimit({ STREMIO_LIVE_STREAM_LIMIT: '1.5' })).toThrow(/positive integer/)
  })
})
