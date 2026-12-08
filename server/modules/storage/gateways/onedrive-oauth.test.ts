import { describe, expect, it, vi } from 'vitest'
import { createOneDriveOAuth } from './onedrive-oauth'

const TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token'
const ACCOUNT_URL = 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName'
const REDIRECT_URI = 'https://app.test/api/storages/onedrive/callback'

const redeemInput = {
  tenantId: 'common',
  clientId: 'client-1',
  clientSecret: null,
  code: 'code-1',
  redirectUri: REDIRECT_URI,
  codeVerifier: 'verifier-1',
}

function microsoftFetch(token: () => Response, account: () => Response, calls: Array<Record<string, unknown>> = []) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    calls.push({
      url,
      method: init?.method,
      body: String(init?.body ?? ''),
      authorization: headers.get('Authorization'),
      contentType: headers.get('Content-Type'),
      accept: headers.get('Accept'),
    })
    if (url === TOKEN_URL) return token()
    if (url === ACCOUNT_URL) return account()
    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch
}

const granted = () => Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3599 })
const account = (body: unknown) => Response.json(body)

describe('OneDrive OAuth client', () => {
  it('sends the browser to the tenant for offline drive access with PKCE', () => {
    const oauth = createOneDriveOAuth()
    const url = new URL(
      oauth.authorizationUrl({
        tenantId: 'consumers',
        clientId: 'client-1',
        redirectUri: REDIRECT_URI,
        state: 'state-1',
        codeChallenge: 'challenge-1',
      }),
    )
    expect(`${url.origin}${url.pathname}`).toBe('https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-1',
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      response_mode: 'query',
      scope: 'https://graph.microsoft.com/Files.ReadWrite offline_access',
      state: 'state-1',
      code_challenge: 'challenge-1',
      code_challenge_method: 'S256',
    })
  })

  it('redeems the code without a client secret and reads the account it was granted for', async () => {
    const calls: Array<Record<string, unknown>> = []
    const oauth = createOneDriveOAuth(microsoftFetch(granted, () => account({ mail: 'owner@example.test' }), calls))

    expect(await oauth.redeemCode(redeemInput)).toEqual({ refreshToken: 'refresh-1', account: 'owner@example.test' })
    expect(calls[0]).toEqual({
      url: TOKEN_URL,
      method: 'POST',
      body: expect.any(String),
      authorization: null,
      contentType: 'application/x-www-form-urlencoded',
      accept: 'application/json',
    })
    const form = Object.fromEntries(new URLSearchParams(String(calls[0]?.body)))
    expect(form).toEqual({
      grant_type: 'authorization_code',
      client_id: 'client-1',
      code: 'code-1',
      redirect_uri: REDIRECT_URI,
      code_verifier: 'verifier-1',
      scope: 'https://graph.microsoft.com/Files.ReadWrite offline_access',
    })
    expect(calls[1]).toEqual({
      url: ACCOUNT_URL,
      method: undefined,
      body: '',
      authorization: 'Bearer access-1',
      contentType: null,
      accept: null,
    })
  })

  it('sends the client secret when the app has one', async () => {
    const calls: Array<Record<string, unknown>> = []
    const oauth = createOneDriveOAuth(microsoftFetch(granted, () => account({}), calls))
    await oauth.redeemCode({ ...redeemInput, clientSecret: 'secret-1' })
    expect(Object.fromEntries(new URLSearchParams(String(calls[0]?.body))).client_secret).toBe('secret-1')
  })

  it('reads the account from the user principal name when the mailbox is absent', async () => {
    const oauth = createOneDriveOAuth(
      microsoftFetch(granted, () => account({ mail: null, userPrincipalName: 'owner@tenant.test' })),
    )
    expect(await oauth.redeemCode(redeemInput)).toEqual({
      refreshToken: 'refresh-1',
      account: 'owner@tenant.test',
    })
    const unnamed = createOneDriveOAuth(microsoftFetch(granted, () => account({ mail: 42, userPrincipalName: '' })))
    expect(await unnamed.redeemCode(redeemInput)).toEqual({ refreshToken: 'refresh-1', account: null })
  })

  it('reports what Microsoft refused, and what it answered without', async () => {
    const redeem = (token: () => Response) =>
      createOneDriveOAuth(microsoftFetch(token, () => account({ mail: 'owner@example.test' })))

    await expect(
      redeem(() =>
        Response.json({ error: 'invalid_grant', error_description: 'AADSTS70000: the code is bad' }, { status: 400 }),
      ).redeemCode(redeemInput),
    ).rejects.toThrow('Microsoft refused the sign-in (HTTP 400, invalid_grant): AADSTS70000: the code is bad')
    await expect(redeem(() => new Response('', { status: 500 })).redeemCode(redeemInput)).rejects.toThrow(
      'Microsoft refused the sign-in (HTTP 500).',
    )
    await expect(redeem(() => Response.json({ refresh_token: '' })).redeemCode(redeemInput)).rejects.toThrow(
      'Microsoft answered the sign-in without a refresh token.',
    )
    await expect(redeem(() => Response.json({ refresh_token: 'refresh-1' })).redeemCode(redeemInput)).rejects.toThrow(
      'Microsoft answered the sign-in without an access token.',
    )
  })

  it('reports a Graph that does not answer for the granted account', async () => {
    const oauth = createOneDriveOAuth(microsoftFetch(granted, () => new Response('denied', { status: 401 })))
    await expect(oauth.redeemCode(redeemInput)).rejects.toThrow(
      'Microsoft Graph did not answer for the authorized account (HTTP 401).',
    )
  })
})
