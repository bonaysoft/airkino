import type { Env } from '@server/env'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { principalKey, readConfig, readStremioLiveStreamLimit } from './config'

const validEnv = {
  PUBLIC_APP_ORIGIN: 'https://airkino.example',
  OIDC_ISSUER: 'https://identity.example/tenant',
  OIDC_CLIENT_ID: 'airkino-client',
  OIDC_ADMIN_SUBJECTS: 'admin-1',
  OIDC_LEGACY_BINDINGS_JSON:
    '[{"issuer":"https://identity.example/tenant","subject":"migrated-1","legacyUserId":"old-user-1"}]',
} as unknown as Env

describe('readConfig', () => {
  it('parses an exact external OIDC deployment and explicit identity bindings', () => {
    const config = readConfig(validEnv)

    expect(config.oidc.adminSubjects).toEqual(new Set([principalKey('https://identity.example/tenant', 'admin-1')]))
    expect(config.oidc.legacyBindings.get(principalKey(config.oidc.issuer, 'migrated-1'))).toBe('old-user-1')
    expect(config.resourceUrl).toBe('https://airkino.example/api')
    expect(config.oidc.redirectUri).toBe('https://airkino.example/auth/callback')
    expect(config.oidc.tokenEndpointAuthMethod).toBe('none')
    expect(config.oidc.allowedAlgorithms).not.toContain('HS256')
  })

  it.each([
    ['missing administrator allowlist', { OIDC_ADMIN_SUBJECTS: '' }],
    ['insecure non-local issuer', { OIDC_ISSUER: 'http://identity.example' }],
    ['secret on a public client', { OIDC_CLIENT_SECRET: 'secret', OIDC_TOKEN_ENDPOINT_AUTH_METHOD: 'none' }],
    ['missing confidential-client secret', { OIDC_TOKEN_ENDPOINT_AUTH_METHOD: 'client_secret_basic' }],
    ['unsupported client authentication', { OIDC_TOKEN_ENDPOINT_AUTH_METHOD: 'private_key_jwt' }],
    ['issuer query', { OIDC_ISSUER: 'https://identity.example/tenant?unexpected=true' }],
    ['invalid legacy binding JSON', { OIDC_LEGACY_BINDINGS_JSON: '{' }],
    ['non-array legacy bindings', { OIDC_LEGACY_BINDINGS_JSON: '{}' }],
    ['malformed legacy binding', { OIDC_LEGACY_BINDINGS_JSON: '[{"subject":"subject-1"}]' }],
  ])('fails fast for %s', (_name, override) => {
    expect(() => readConfig({ ...validEnv, ...override } as Env)).toThrow()
  })

  it('rejects duplicate legacy targets so migration cannot merge identities', () => {
    expect(() =>
      readConfig({
        ...validEnv,
        OIDC_LEGACY_BINDINGS_JSON: JSON.stringify([
          { issuer: validEnv.OIDC_ISSUER, subject: 'subject-1', legacyUserId: 'old-user-1' },
          { issuer: validEnv.OIDC_ISSUER, subject: 'subject-2', legacyUserId: 'old-user-1' },
        ]),
      } as Env),
    ).toThrow(/unique/)
  })

  it('defaults confidential clients to client_secret_basic and accepts an explicit post method', () => {
    const config = readConfig({
      ...validEnv,
      OIDC_CLIENT_SECRET: 'client-secret',
      OIDC_LEGACY_BINDINGS_JSON: '',
    } as Env)
    expect(config.oidc.tokenEndpointAuthMethod).toBe('client_secret_basic')
    expect(config.oidc.clientSecret).toBe('client-secret')
    expect(config.oidc.legacyBindings.size).toBe(0)

    expect(
      readConfig({
        ...validEnv,
        OIDC_CLIENT_SECRET: 'client-secret',
        OIDC_TOKEN_ENDPOINT_AUTH_METHOD: 'client_secret_post',
      } as Env).oidc.tokenEndpointAuthMethod,
    ).toBe('client_secret_post')
  })

  it('preserves an issuer with a significant trailing slash', () => {
    const issuer = 'https://identity.example/tenant/'
    const config = readConfig({
      ...validEnv,
      OIDC_ISSUER: issuer,
      OIDC_ADMIN_SUBJECTS: 'admin-1',
      OIDC_LEGACY_BINDINGS_JSON: '[]',
    } as Env)
    expect(config.oidc.issuer).toBe(issuer)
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
