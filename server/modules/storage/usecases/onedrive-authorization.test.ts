import { decryptConnectorPayload, encryptConnectorPayload } from '@server/modules/platform/domain/connector-credentials'
import { describe, expect, it, vi } from 'vitest'
import { type OneDriveOAuth, OneDriveOAuthError } from '../ports'
import {
  completeOneDriveAuthorization,
  OneDriveAuthorizationError,
  startOneDriveAuthorization,
} from './onedrive-authorization'

const SECRET = '0123456789abcdef0123456789abcdef'
const REDIRECT_URI = 'https://app.test/api/storages/onedrive/callback'
const CLIENT: { tenantId: string; clientId: string; clientSecret: string | null } = {
  tenantId: 'consumers',
  clientId: 'client-1',
  clientSecret: 'secret-1',
}

function fakeOneDriveOAuth() {
  const grants = new Map<string, { clientId: string; clientSecret: string | null; tenantId: string }>()
  let failure: Error | null = null
  const oauth = {
    authorizationUrl: vi.fn(
      (input: { tenantId: string; clientId: string; redirectUri: string; state: string; codeChallenge: string }) =>
        `https://login.microsoftonline.com/${input.tenantId}/oauth2/v2.0/authorize?${new URLSearchParams({
          client_id: input.clientId,
          redirect_uri: input.redirectUri,
          state: input.state,
          code_challenge: input.codeChallenge,
        }).toString()}`,
    ),
    redeemCode: vi.fn(
      async (input: { tenantId: string; clientId: string; clientSecret: string | null; code: string }) => {
        if (failure) throw failure
        const grant = grants.get(input.code)
        if (
          !grant ||
          grant.clientId !== input.clientId ||
          grant.clientSecret !== input.clientSecret ||
          grant.tenantId !== input.tenantId
        ) {
          throw new OneDriveOAuthError('Microsoft refused the sign-in (HTTP 400, invalid_grant).')
        }
        grants.delete(input.code)
        return { refreshToken: `refresh-${input.code}`, account: 'owner@example.test' }
      },
    ),
  } satisfies OneDriveOAuth
  return {
    oauth,
    grant(code: string, client = CLIENT) {
      grants.set(code, { ...client })
    },
    fail(error: Error) {
      failure = error
    },
  }
}

function start(oauth: OneDriveOAuth, input = CLIENT, now = Date.now()) {
  return startOneDriveAuthorization({ oneDriveOAuth: oauth }, SECRET, { ...input, redirectUri: REDIRECT_URI }, now)
}

function stateOf(authorizationUrl: string): string {
  return new URL(authorizationUrl).searchParams.get('state') ?? ''
}

function complete(
  oauth: OneDriveOAuth,
  transaction: string,
  overrides: Partial<{
    state: string | undefined
    code: string | undefined
    error: string | undefined
    errorDescription: string | undefined
  }> = {},
  now = Date.now(),
) {
  return completeOneDriveAuthorization(
    { oneDriveOAuth: oauth },
    SECRET,
    {
      transaction,
      state: undefined,
      code: 'code-1',
      error: undefined,
      errorDescription: undefined,
      redirectUri: REDIRECT_URI,
      ...overrides,
    },
    now,
  )
}

describe('OneDrive authorization', () => {
  it('seals the client and the PKCE verifier with the tenant it was started for', async () => {
    const { oauth } = fakeOneDriveOAuth()
    const started = await start(oauth)
    const url = new URL(started.authorizationUrl)
    expect(url.pathname).toBe('/consumers/oauth2/v2.0/authorize')
    expect(url.searchParams.get('code_challenge')).toBeTruthy()
    expect(url.searchParams.get('client_id')).toBe(CLIENT.clientId)

    const sealed = (await decryptConnectorPayload(SECRET, started.transaction)) as Record<string, unknown>
    expect(sealed).toMatchObject({
      purpose: 'onedrive-authorization',
      tenantId: 'consumers',
      clientId: CLIENT.clientId,
      clientSecret: CLIENT.clientSecret,
      state: url.searchParams.get('state'),
    })
    expect(typeof sealed.codeVerifier).toBe('string')
  })

  it('redeems the code for the started tenant and client, and keeps a public client secretless', async () => {
    const { oauth, grant } = fakeOneDriveOAuth()
    grant('code-1', { tenantId: 'consumers', clientId: 'client-1', clientSecret: null })
    const started = await start(oauth, { tenantId: 'consumers', clientId: 'client-1', clientSecret: null })
    expect(await complete(oauth, started.transaction, { state: stateOf(started.authorizationUrl) })).toEqual({
      refreshToken: 'refresh-code-1',
      account: 'owner@example.test',
    })
    expect(oauth.redeemCode).toHaveBeenCalledWith(
      expect.objectContaining({ clientSecret: null, tenantId: 'consumers' }),
    )
  })

  it('refuses a transaction of another purpose, an expired one, and another state', async () => {
    const { oauth } = fakeOneDriveOAuth()
    const started = await start(oauth)
    const foreign = await encryptConnectorPayload(SECRET, {
      purpose: 'zpan-authorization',
      expiresAt: Date.now() + 60_000,
    })
    await expect(complete(oauth, foreign, { state: stateOf(started.authorizationUrl) })).rejects.toThrow(
      OneDriveAuthorizationError,
    )
    await expect(
      complete(oauth, started.transaction, { state: stateOf(started.authorizationUrl) }, Date.now() + 11 * 60 * 1000),
    ).rejects.toThrow('The Microsoft authorization expired or was started elsewhere; start it again.')
    await expect(complete(oauth, started.transaction, { state: 'other' })).rejects.toThrow(
      'The Microsoft authorization does not match the one Airtrove started; start it again.',
    )
    await expect(complete(oauth, started.transaction, { state: undefined })).rejects.toThrow(
      'The Microsoft authorization does not match the one Airtrove started; start it again.',
    )
    await expect(complete(oauth, 'not-a-transaction', { state: 'any' })).rejects.toThrow(OneDriveAuthorizationError)
  })

  it('reports a declined authorization, another refusal, and a missing code', async () => {
    const { oauth } = fakeOneDriveOAuth()
    const started = await start(oauth)
    const state = stateOf(started.authorizationUrl)
    await expect(complete(oauth, started.transaction, { state, error: 'access_denied' })).rejects.toThrow(
      'The authorization was declined in Microsoft.',
    )
    await expect(
      complete(oauth, started.transaction, { state, error: 'consent_required', errorDescription: 'Needs admin' }),
    ).rejects.toThrow('Microsoft did not authorize Airtrove (consent_required): Needs admin')
    await expect(complete(oauth, started.transaction, { state, code: undefined })).rejects.toThrow(
      'Microsoft returned no authorization code.',
    )
  })

  it('carries a refusal from Microsoft as its own error', async () => {
    const { oauth, fail } = fakeOneDriveOAuth()
    const started = await start(oauth)
    fail(new OneDriveOAuthError('Microsoft refused the sign-in (HTTP 400, invalid_grant).'))
    const failure = complete(oauth, started.transaction, { state: stateOf(started.authorizationUrl) })
    await expect(failure).rejects.toThrow(OneDriveAuthorizationError)
    await expect(failure).rejects.toThrow('Microsoft refused the sign-in (HTTP 400, invalid_grant).')
  })

  it('refuses to start or finish when Microsoft sign-in is not configured', async () => {
    await expect(startOneDriveAuthorization({}, SECRET, { ...CLIENT, redirectUri: REDIRECT_URI })).rejects.toThrow(
      'Microsoft sign-in is not configured.',
    )
    await expect(
      completeOneDriveAuthorization({}, SECRET, {
        transaction: 'x',
        state: 'x',
        code: 'x',
        error: undefined,
        errorDescription: undefined,
        redirectUri: REDIRECT_URI,
      }),
    ).rejects.toThrow('Microsoft sign-in is not configured.')
  })
})
