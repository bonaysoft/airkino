import { decryptConnectorPayload, encryptConnectorPayload } from '@server/modules/platform/domain/connector-credentials'
import { describe, expect, it, vi } from 'vitest'
import { type GoogleDriveOAuth, GoogleDriveOAuthError } from '../ports'
import {
  completeGoogleDriveAuthorization,
  GoogleDriveAuthorizationError,
  startGoogleDriveAuthorization,
} from './google-drive-authorization'

const SECRET = '0123456789abcdef0123456789abcdef'
const REDIRECT_URI = 'https://app.test/api/storages/google-drive/callback'
const CLIENT = { clientId: 'client-1', clientSecret: 'secret-1' }

function fakeGoogleDriveOAuth() {
  const grants = new Map<string, { clientId: string; clientSecret: string; verifier: string }>()
  let failure: Error | null = null
  const oauth = {
    authorizationUrl: vi.fn(
      (input: { clientId: string; redirectUri: string; state: string; codeChallenge: string }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
          client_id: input.clientId,
          redirect_uri: input.redirectUri,
          state: input.state,
          code_challenge: input.codeChallenge,
        }).toString()}`,
    ),
    redeemCode: vi.fn(async (input: { clientId: string; clientSecret: string; code: string; codeVerifier: string }) => {
      if (failure) throw failure
      const grant = grants.get(input.code)
      if (!grant || grant.clientId !== input.clientId || grant.clientSecret !== input.clientSecret) {
        throw new GoogleDriveOAuthError('Google refused the sign-in (HTTP 400, invalid_grant).')
      }
      grants.delete(input.code)
      return { refreshToken: `refresh-${input.code}`, account: 'owner@example.test' }
    }),
  } satisfies GoogleDriveOAuth
  return {
    oauth,
    grant(code: string, client = CLIENT, verifier = 'any-verifier') {
      grants.set(code, { ...client, verifier })
    },
    fail(error: Error) {
      failure = error
    },
  }
}

async function started(oauth: GoogleDriveOAuth, now = Date.now()) {
  return startGoogleDriveAuthorization(
    { googleDriveOAuth: oauth },
    SECRET,
    { ...CLIENT, redirectUri: REDIRECT_URI },
    now,
  )
}

describe('Google Drive authorization', () => {
  it('asks Google for a code with the administrator’s own client and seals the whole attempt', async () => {
    const { oauth } = fakeGoogleDriveOAuth()
    const startedAttempt = await started(oauth, 1_000)
    const url = new URL(startedAttempt.authorizationUrl)
    const transaction = (await decryptConnectorPayload(SECRET, startedAttempt.transaction)) as Record<string, unknown>

    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('client_id')).toBe(CLIENT.clientId)
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI)
    expect(transaction).toEqual({
      purpose: 'google-drive-authorization',
      clientId: CLIENT.clientId,
      clientSecret: CLIENT.clientSecret,
      state: url.searchParams.get('state'),
      codeVerifier: expect.any(String),
      expiresAt: 1_000 + 10 * 60 * 1000,
    })
    expect(startedAttempt.expiresAt).toBe(1_000 + 10 * 60 * 1000)
    expect(url.searchParams.get('code_challenge')).toBe(await s256(String(transaction.codeVerifier)))
  })

  it('starts a different attempt every time', async () => {
    const { oauth } = fakeGoogleDriveOAuth()
    const first = await started(oauth)
    const second = await started(oauth)
    expect(second.authorizationUrl).not.toBe(first.authorizationUrl)
    expect(second.transaction).not.toBe(first.transaction)
  })

  it('hands back the refresh token for the account once Google accepts the code', async () => {
    const { oauth, grant } = fakeGoogleDriveOAuth()
    grant('code-1')
    const startedAttempt = await started(oauth)
    const completed = await completeGoogleDriveAuthorization({ googleDriveOAuth: oauth }, SECRET, {
      transaction: startedAttempt.transaction,
      state: new URL(startedAttempt.authorizationUrl).searchParams.get('state') ?? undefined,
      code: 'code-1',
      error: undefined,
      errorDescription: undefined,
      redirectUri: REDIRECT_URI,
    })
    expect(completed).toEqual({ refreshToken: 'refresh-code-1', account: 'owner@example.test' })
    expect(oauth.redeemCode).toHaveBeenCalledWith({
      clientId: CLIENT.clientId,
      clientSecret: CLIENT.clientSecret,
      code: 'code-1',
      redirectUri: REDIRECT_URI,
      codeVerifier: expect.any(String),
    })
  })

  it('refuses an attempt it did not start, an expired one, or another state', async () => {
    const { oauth, grant } = fakeGoogleDriveOAuth()
    grant('code-1')
    const startedAttempt = await started(oauth, 1_000)
    const state = new URL(startedAttempt.authorizationUrl).searchParams.get('state') ?? undefined
    const input = { code: 'code-1', error: undefined, errorDescription: undefined, redirectUri: REDIRECT_URI }

    await expect(
      completeGoogleDriveAuthorization(
        { googleDriveOAuth: oauth },
        SECRET,
        { ...input, transaction: undefined, state },
        1_000,
      ),
    ).rejects.toThrow('The Google authorization expired or was started elsewhere; start it again.')

    await expect(
      completeGoogleDriveAuthorization(
        { googleDriveOAuth: oauth },
        SECRET,
        { ...input, transaction: startedAttempt.transaction, state },
        1_000 + 10 * 60 * 1000 + 1,
      ),
    ).rejects.toThrow('The Google authorization expired or was started elsewhere; start it again.')

    const foreign = await encryptConnectorPayload(SECRET, { purpose: 'zpan-authorization', expiresAt: 9_999_999 })
    await expect(
      completeGoogleDriveAuthorization(
        { googleDriveOAuth: oauth },
        SECRET,
        { ...input, transaction: foreign, state },
        1_000,
      ),
    ).rejects.toThrow('The Google authorization expired or was started elsewhere; start it again.')

    await expect(
      completeGoogleDriveAuthorization(
        { googleDriveOAuth: oauth },
        SECRET,
        { ...input, transaction: startedAttempt.transaction, state: 'another-state' },
        1_000,
      ),
    ).rejects.toThrow('The Google authorization does not match the one Airtrove started; start it again.')

    await expect(
      completeGoogleDriveAuthorization(
        { googleDriveOAuth: oauth },
        SECRET,
        { ...input, transaction: startedAttempt.transaction, state: undefined },
        1_000,
      ),
    ).rejects.toThrow('The Google authorization does not match the one Airtrove started; start it again.')
  })

  it('tells the administrator which way the consent ended', async () => {
    const { oauth } = fakeGoogleDriveOAuth()
    const startedAttempt = await started(oauth)
    const state = new URL(startedAttempt.authorizationUrl).searchParams.get('state') ?? undefined
    const complete = (input: { code?: string; error?: string; errorDescription?: string }) =>
      completeGoogleDriveAuthorization({ googleDriveOAuth: oauth }, SECRET, {
        transaction: startedAttempt.transaction,
        state,
        code: input.code,
        error: input.error,
        errorDescription: input.errorDescription,
        redirectUri: REDIRECT_URI,
      })

    await expect(complete({ error: 'access_denied', errorDescription: 'declined' })).rejects.toThrow(
      'The authorization was declined in Google.',
    )
    await expect(complete({ error: 'invalid_scope' })).rejects.toThrow(
      'Google did not authorize Airtrove (invalid_scope).',
    )
    await expect(complete({ error: 'invalid_scope', errorDescription: 'bad scope' })).rejects.toThrow(
      'Google did not authorize Airtrove (invalid_scope): bad scope',
    )
    await expect(complete({})).rejects.toThrow('Google returned no authorization code.')
  })

  it('passes on what Google refused at the token endpoint', async () => {
    const { oauth } = fakeGoogleDriveOAuth()
    const startedAttempt = await started(oauth)
    const state = new URL(startedAttempt.authorizationUrl).searchParams.get('state') ?? undefined
    await expect(
      completeGoogleDriveAuthorization({ googleDriveOAuth: oauth }, SECRET, {
        transaction: startedAttempt.transaction,
        state,
        code: 'unknown-code',
        error: undefined,
        errorDescription: undefined,
        redirectUri: REDIRECT_URI,
      }),
    ).rejects.toThrow(GoogleDriveAuthorizationError)
    await expect(
      completeGoogleDriveAuthorization({ googleDriveOAuth: oauth }, SECRET, {
        transaction: startedAttempt.transaction,
        state,
        code: 'unknown-code',
        error: undefined,
        errorDescription: undefined,
        redirectUri: REDIRECT_URI,
      }),
    ).rejects.toThrow('Google refused the sign-in (HTTP 400, invalid_grant).')
  })

  it('accepts an attempt until the second it expires', async () => {
    const { oauth, grant } = fakeGoogleDriveOAuth()
    grant('code-1')
    const startedAttempt = await started(oauth, 1_000)
    const state = new URL(startedAttempt.authorizationUrl).searchParams.get('state') ?? undefined
    const complete = (now: number) =>
      completeGoogleDriveAuthorization(
        { googleDriveOAuth: oauth },
        SECRET,
        {
          transaction: startedAttempt.transaction,
          state,
          code: 'code-1',
          error: undefined,
          errorDescription: undefined,
          redirectUri: REDIRECT_URI,
        },
        now,
      )

    expect(await complete(1_000 + 10 * 60 * 1000)).toEqual({
      refreshToken: 'refresh-code-1',
      account: 'owner@example.test',
    })
    await expect(complete(1_000 + 10 * 60 * 1000 + 1)).rejects.toThrow(
      'The Google authorization expired or was started elsewhere; start it again.',
    )
  })

  it('keeps what Google refused as the cause, and passes an unexpected failure through', async () => {
    const { oauth, grant, fail } = fakeGoogleDriveOAuth()
    grant('code-1')
    const startedAttempt = await started(oauth)
    const state = new URL(startedAttempt.authorizationUrl).searchParams.get('state') ?? undefined
    const complete = () =>
      completeGoogleDriveAuthorization({ googleDriveOAuth: oauth }, SECRET, {
        transaction: startedAttempt.transaction,
        state,
        code: 'code-1',
        error: undefined,
        errorDescription: undefined,
        redirectUri: REDIRECT_URI,
      })

    const refused = new GoogleDriveOAuthError('Google refused the sign-in (HTTP 400, invalid_grant).')
    fail(refused)
    await expect(complete()).rejects.toMatchObject({
      name: 'GoogleDriveAuthorizationError',
      message: 'Google refused the sign-in (HTTP 400, invalid_grant).',
      cause: refused,
    })

    const unexpected = new TypeError('network down')
    fail(unexpected)
    await expect(complete()).rejects.toBe(unexpected)
  })

  it('refuses to start or finish without a configured Google client', async () => {
    await expect(startGoogleDriveAuthorization({}, SECRET, { ...CLIENT, redirectUri: REDIRECT_URI })).rejects.toThrow(
      'Google sign-in is not configured.',
    )
    await expect(
      completeGoogleDriveAuthorization({}, SECRET, {
        transaction: undefined,
        state: undefined,
        code: undefined,
        error: undefined,
        errorDescription: undefined,
        redirectUri: REDIRECT_URI,
      }),
    ).rejects.toThrow('Google sign-in is not configured.')
  })
})

async function s256(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  return btoa(String.fromCharCode(...digest))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '')
}
