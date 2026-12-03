import { ZpanGrantError, ZpanOAuthError } from '@server/usecases/ports'
import { describe, expect, it, vi } from 'vitest'
import { createZpanOAuth, ZPAN_OAUTH_SCOPE } from './zpan-oauth'

const ORIGIN = 'https://drive.zpan.test'
const METADATA = {
  issuer: `${ORIGIN}/api/auth`,
  authorization_endpoint: `${ORIGIN}/api/auth/oauth2/authorize`,
  token_endpoint: `${ORIGIN}/api/auth/oauth2/token`,
  registration_endpoint: `${ORIGIN}/api/auth/oauth2/register`,
}
const CLIENT = { clientId: 'client 1', clientSecret: 'secret:1' }

function zpan(token: (form: URLSearchParams, request: Request) => Response) {
  const requests: Array<ReturnType<Request['clone']>> = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    requests.push(request.clone())
    const url = new URL(request.url)
    if (url.pathname === '/.well-known/oauth-authorization-server/api/auth') return Response.json(METADATA)
    if (url.pathname === '/api/auth/oauth2/register') {
      return Response.json({ client_id: 'client 1', client_secret: 'secret:1' }, { status: 201 })
    }
    if (url.pathname === '/api/auth/oauth2/token') return token(new URLSearchParams(await request.text()), request)
    return new Response(null, { status: 404 })
  })
  return { oauth: createZpanOAuth(fetchMock as typeof fetch, () => 1_000_000), requests, fetchMock }
}

describe('ZPan OAuth client', () => {
  it('registers as a standard confidential client, without JWKS, DPoP, or token exchange', async () => {
    const { oauth, requests } = zpan(() => new Response(null, { status: 500 }))
    await expect(oauth.register(`${ORIGIN}/`, 'https://airkino.test/api/storages/zpan/callback')).resolves.toEqual(
      CLIENT,
    )
    const registration = requests.find((request) => request.url.endsWith('/oauth2/register'))
    expect(await registration?.json()).toEqual({
      client_name: 'Airkino',
      application_type: 'web',
      redirect_uris: ['https://airkino.test/api/storages/zpan/callback'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_basic',
      scope: ZPAN_OAUTH_SCOPE,
    })
  })

  it('sends the user to the authorize endpoint with PKCE and no resource or authorization details', async () => {
    const { oauth } = zpan(() => new Response(null, { status: 500 }))
    const url = new URL(
      await oauth.authorizationUrl(ORIGIN, {
        client: CLIENT,
        redirectUri: 'https://airkino.test/cb',
        state: 'state-1',
        codeChallenge: 'challenge-1',
      }),
    )
    expect(`${url.origin}${url.pathname}`).toBe(METADATA.authorization_endpoint)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'client 1',
      redirect_uri: 'https://airkino.test/cb',
      scope: ZPAN_OAUTH_SCOPE,
      state: 'state-1',
      code_challenge: 'challenge-1',
      code_challenge_method: 'S256',
    })
  })

  it('redeems the code and the refresh token with HTTP Basic client authentication', async () => {
    const { oauth } = zpan((form, request) => {
      expect(request.headers.get('Authorization')).toBe(`Basic ${btoa('client+1:secret%3A1')}`)
      expect(request.headers.get('DPoP')).toBeNull()
      if (form.get('grant_type') === 'authorization_code') {
        expect(Object.fromEntries(form)).toEqual({
          grant_type: 'authorization_code',
          code: 'code-1',
          redirect_uri: 'https://airkino.test/cb',
          code_verifier: 'verifier-1',
        })
        return Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 900 })
      }
      expect(Object.fromEntries(form)).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh-1' })
      return Response.json({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 900 })
    })
    await expect(
      oauth.redeemCode(ORIGIN, {
        client: CLIENT,
        code: 'code-1',
        redirectUri: 'https://airkino.test/cb',
        codeVerifier: 'verifier-1',
      }),
    ).resolves.toEqual({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: 1_900_000 })
    await expect(oauth.refresh(ORIGIN, { client: CLIENT, refreshToken: 'refresh-1' })).resolves.toEqual({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresAt: 1_900_000,
    })
  })

  it('tells a refused grant apart from other failures', async () => {
    const { oauth } = zpan((form) =>
      form.get('refresh_token') === 'revoked'
        ? Response.json({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, { status: 400 })
        : Response.json({ error: 'server_error' }, { status: 500 }),
    )
    await expect(oauth.refresh(ORIGIN, { client: CLIENT, refreshToken: 'revoked' })).rejects.toThrow(ZpanGrantError)
    const failure = oauth.refresh(ORIGIN, { client: CLIENT, refreshToken: 'other' })
    await expect(failure).rejects.toThrow(ZpanOAuthError)
    await expect(failure).rejects.not.toThrow(ZpanGrantError)
  })

  it('refuses a ZPan that publishes no OAuth metadata, and tries discovery again next time', async () => {
    const fetchMock = vi.fn(async () => new Response('not found', { status: 404 }))
    const oauth = createZpanOAuth(fetchMock as typeof fetch)
    await expect(oauth.register(ORIGIN, 'https://airkino.test/cb')).rejects.toThrow('does not publish ZPan OAuth')
    await expect(oauth.register(ORIGIN, 'https://airkino.test/cb')).rejects.toThrow(ZpanOAuthError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('explains a ZPan it cannot reach, cannot trust, or that answers without what Airkino needs', async () => {
    const unreachable = createZpanOAuth((async () => {
      throw new TypeError('fetch failed')
    }) as typeof fetch)
    await expect(unreachable.register(ORIGIN, 'https://airkino.test/cb')).rejects.toThrow('could not be reached')

    const impostor = createZpanOAuth((async () =>
      Response.json({ ...METADATA, issuer: 'https://elsewhere.test/api/auth' })) as typeof fetch)
    await expect(impostor.register(ORIGIN, 'https://airkino.test/cb')).rejects.toThrow('cannot use')

    const answers = (register: Response, token: Response) =>
      createZpanOAuth((async (input: RequestInfo | URL) => {
        const path = new URL(String(input instanceof Request ? input.url : input)).pathname
        if (path.startsWith('/.well-known/')) return Response.json(METADATA)
        return path.endsWith('/register') ? register.clone() : token.clone()
      }) as typeof fetch)
    await expect(
      answers(
        Response.json(
          { error: 'invalid_redirect_uri', error_description: 'redirect_uri must use HTTPS' },
          { status: 400 },
        ),
        new Response(),
      ).register(ORIGIN, 'http://airkino.lan/cb'),
    ).rejects.toThrow('ZPan refused to register Airkino (HTTP 400): redirect_uri must use HTTPS')
    await expect(
      answers(Response.json({ client_id: 'public-client' }, { status: 201 }), new Response()).register(
        ORIGIN,
        'https://airkino.test/cb',
      ),
    ).rejects.toThrow('without a client ID and a client secret')
    await expect(
      answers(new Response(), Response.json({ access_token: 'access-only' })).refresh(ORIGIN, {
        client: CLIENT,
        refreshToken: 'refresh-1',
      }),
    ).rejects.toThrow('without an access token and a refresh token')
  })
})
