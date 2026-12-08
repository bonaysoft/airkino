import { describe, expect, it, vi } from 'vitest'
import { createGoogleDriveOAuth } from './google-drive-oauth'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const ABOUT_URL = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)'
const REDIRECT_URI = 'https://app.test/api/storages/google-drive/callback'

const redeemInput = {
  clientId: 'client-1',
  clientSecret: 'secret-1',
  code: 'code-1',
  redirectUri: REDIRECT_URI,
  codeVerifier: 'verifier-1',
}

function googleFetch(token: () => Response, about: () => Response, calls: Array<Record<string, unknown>> = []) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({
      url,
      method: init?.method,
      body: String(init?.body ?? ''),
      authorization: new Headers(init?.headers).get('Authorization'),
      contentType: new Headers(init?.headers).get('Content-Type'),
      accept: new Headers(init?.headers).get('Accept'),
    })
    if (url === TOKEN_URL) return token()
    if (url === ABOUT_URL) return about()
    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch
}

const granted = () => Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3599 })
const account = (email: unknown) => Response.json({ user: { emailAddress: email } })

describe('Google Drive OAuth client', () => {
  it('sends the browser to Google for offline drive access with PKCE', () => {
    const oauth = createGoogleDriveOAuth()
    const url = new URL(
      oauth.authorizationUrl({
        clientId: 'client-1',
        redirectUri: REDIRECT_URI,
        state: 'state-1',
        codeChallenge: 'challenge-1',
      }),
    )
    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: REDIRECT_URI,
      scope: 'https://www.googleapis.com/auth/drive',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state: 'state-1',
      code_challenge: 'challenge-1',
      code_challenge_method: 'S256',
    })
  })

  it('redeems the code for a refresh token and reads the account it was granted for', async () => {
    const calls: Array<Record<string, unknown>> = []
    const oauth = createGoogleDriveOAuth(googleFetch(granted, () => account('owner@example.test'), calls))

    expect(await oauth.redeemCode(redeemInput)).toEqual({
      refreshToken: 'refresh-1',
      account: 'owner@example.test',
    })
    expect(calls[0]).toEqual({
      url: TOKEN_URL,
      method: 'POST',
      body: expect.any(String),
      authorization: null,
      contentType: 'application/x-www-form-urlencoded',
      accept: 'application/json',
    })
    expect(Object.fromEntries(new URLSearchParams(String(calls[0]?.body)))).toEqual({
      grant_type: 'authorization_code',
      code: 'code-1',
      client_id: 'client-1',
      client_secret: 'secret-1',
      redirect_uri: REDIRECT_URI,
      code_verifier: 'verifier-1',
    })
    expect(calls[1]).toEqual({
      url: ABOUT_URL,
      method: undefined,
      body: '',
      authorization: 'Bearer access-1',
      contentType: null,
      accept: null,
    })
  })

  it('redeems through the runtime fetch when no other is given', async () => {
    const stub = vi.fn(googleFetch(granted, () => account('owner@example.test')))
    vi.stubGlobal('fetch', stub)
    try {
      const oauth = createGoogleDriveOAuth()
      expect(await oauth.redeemCode(redeemInput)).toEqual({
        refreshToken: 'refresh-1',
        account: 'owner@example.test',
      })
      expect(stub).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reports an account Google does not name', async () => {
    const redeem = async (about: () => Response) =>
      createGoogleDriveOAuth(googleFetch(granted, about)).redeemCode(redeemInput)
    expect(await redeem(() => account(undefined))).toEqual({ refreshToken: 'refresh-1', account: null })
    expect(await redeem(() => account(''))).toEqual({ refreshToken: 'refresh-1', account: null })
    expect(await redeem(() => account(42))).toEqual({ refreshToken: 'refresh-1', account: null })
    expect(await redeem(() => Response.json({}))).toEqual({ refreshToken: 'refresh-1', account: null })
    expect(await redeem(() => Response.json(null))).toEqual({ refreshToken: 'refresh-1', account: null })
    expect(await redeem(() => new Response('', { status: 200 }))).toEqual({
      refreshToken: 'refresh-1',
      account: null,
    })
  })

  it('reports what Google refused, and what it answered without', async () => {
    const redeem = (token: () => Response) =>
      createGoogleDriveOAuth(googleFetch(token, () => account('owner@example.test')))

    await expect(
      redeem(() =>
        Response.json({ error: 'invalid_grant', error_description: 'Bad Request' }, { status: 400 }),
      ).redeemCode(redeemInput),
    ).rejects.toThrow('Google refused the sign-in (HTTP 400, invalid_grant): Bad Request')
    await expect(
      redeem(() => Response.json({ error: 'invalid_grant' }, { status: 400 })).redeemCode(redeemInput),
    ).rejects.toThrow('Google refused the sign-in (HTTP 400, invalid_grant).')
    await expect(
      redeem(() => Response.json({ error_description: 'No client' }, { status: 401 })).redeemCode(redeemInput),
    ).rejects.toThrow('Google refused the sign-in (HTTP 401): No client')
    await expect(
      redeem(() => Response.json({ error: 42, error_description: 43 }, { status: 400 })).redeemCode(redeemInput),
    ).rejects.toThrow('Google refused the sign-in (HTTP 400).')
    await expect(redeem(() => new Response('', { status: 500 })).redeemCode(redeemInput)).rejects.toThrow(
      'Google refused the sign-in (HTTP 500).',
    )

    await expect(redeem(() => new Response('', { status: 200 })).redeemCode(redeemInput)).rejects.toThrow(
      'Google answered the sign-in without a refresh token.',
    )
    await expect(redeem(() => Response.json({ refresh_token: '' })).redeemCode(redeemInput)).rejects.toThrow(
      'Google answered the sign-in without a refresh token.',
    )
    await expect(redeem(() => Response.json({ refresh_token: 42 })).redeemCode(redeemInput)).rejects.toThrow(
      'Google answered the sign-in without a refresh token.',
    )
    await expect(
      redeem(() => Response.json({ refresh_token: 'refresh-1', access_token: '' })).redeemCode(redeemInput),
    ).rejects.toThrow('Google answered the sign-in without an access token.')
    await expect(redeem(() => Response.json({ refresh_token: 'refresh-1' })).redeemCode(redeemInput)).rejects.toThrow(
      'Google answered the sign-in without an access token.',
    )
    await expect(
      redeem(() => Response.json({ refresh_token: 'refresh-1', access_token: 42 })).redeemCode(redeemInput),
    ).rejects.toThrow('Google answered the sign-in without an access token.')
  })

  it('reports a Drive that does not answer for the granted account', async () => {
    const oauth = createGoogleDriveOAuth(googleFetch(granted, () => new Response('denied', { status: 403 })))
    await expect(oauth.redeemCode(redeemInput)).rejects.toThrow(
      'Google Drive did not answer for the authorized account (HTTP 403).',
    )
  })
})
