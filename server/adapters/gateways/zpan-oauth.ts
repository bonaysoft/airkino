import {
  ZpanGrantError,
  type ZpanOAuth,
  type ZpanOAuthClient,
  ZpanOAuthError,
  type ZpanTokens,
} from '@server/usecases/ports'

/** What Airkino asks a ZPan user to approve: reading and writing files and checking quota in one workspace, kept while offline. */
export const ZPAN_OAUTH_SCOPE = 'offline_access objects:read objects:create quota:read'

interface ZpanAuthorizationServer {
  authorizationEndpoint: string
  tokenEndpoint: string
  registrationEndpoint: string
}

export function createZpanOAuth(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
  now: () => number = () => Date.now(),
): ZpanOAuth {
  const discovered = new Map<string, Promise<ZpanAuthorizationServer>>()

  // ZPan's authorization server lives at {origin}/api/auth (RFC 8414 path-inserted metadata).
  function server(endpoint: string): Promise<ZpanAuthorizationServer> {
    const origin = new URL(endpoint).origin
    let metadata = discovered.get(origin)
    if (!metadata) {
      metadata = discover(origin)
      discovered.set(origin, metadata)
      metadata.catch(() => discovered.delete(origin))
    }
    return metadata
  }

  async function discover(origin: string): Promise<ZpanAuthorizationServer> {
    const issuer = `${origin}/api/auth`
    let response: Response
    try {
      response = await fetchImpl(`${origin}/.well-known/oauth-authorization-server/api/auth`, {
        headers: { Accept: 'application/json' },
      })
    } catch (cause) {
      throw new ZpanOAuthError(`ZPan could not be reached at ${origin}.`, { cause })
    }
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null
    if (!response.ok || !body) {
      throw new ZpanOAuthError(`${origin} does not publish ZPan OAuth metadata (HTTP ${response.status}).`)
    }
    const authorizationEndpoint = body.authorization_endpoint
    const tokenEndpoint = body.token_endpoint
    const registrationEndpoint = body.registration_endpoint
    if (
      body.issuer !== issuer ||
      typeof authorizationEndpoint !== 'string' ||
      typeof tokenEndpoint !== 'string' ||
      typeof registrationEndpoint !== 'string'
    ) {
      throw new ZpanOAuthError(`${origin} publishes ZPan OAuth metadata Airkino cannot use.`)
    }
    return { authorizationEndpoint, tokenEndpoint, registrationEndpoint }
  }

  async function tokenRequest(
    endpoint: string,
    client: ZpanOAuthClient,
    form: Record<string, string>,
  ): Promise<ZpanTokens> {
    const { tokenEndpoint } = await server(endpoint)
    const response = await fetchImpl(tokenEndpoint, {
      method: 'POST',
      headers: {
        Authorization: basicAuthorization(client),
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams(form).toString(),
    })
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null
    if (!response.ok) {
      const error = typeof body?.error === 'string' ? body.error : null
      const description = typeof body?.error_description === 'string' ? body.error_description : null
      const message = `ZPan refused the token request (HTTP ${response.status}${error ? `, ${error}` : ''})${description ? `: ${description}` : '.'}`
      if (error === 'invalid_grant' || error === 'invalid_client' || error === 'unauthorized_client') {
        throw new ZpanGrantError(message)
      }
      throw new ZpanOAuthError(message)
    }
    const accessToken = body?.access_token
    const refreshToken = body?.refresh_token
    if (typeof accessToken !== 'string' || !accessToken || typeof refreshToken !== 'string' || !refreshToken) {
      throw new ZpanOAuthError('ZPan answered the token request without an access token and a refresh token.')
    }
    const expiresIn = typeof body?.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 300
    return { accessToken, refreshToken, expiresAt: now() + expiresIn * 1000 }
  }

  return {
    async register(endpoint, redirectUri) {
      const { registrationEndpoint } = await server(endpoint)
      const response = await fetchImpl(registrationEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          client_name: 'Airkino',
          application_type: 'web',
          redirect_uris: [redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'client_secret_basic',
          scope: ZPAN_OAUTH_SCOPE,
        }),
      })
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null
      if (!response.ok) {
        const detail = typeof body?.error_description === 'string' ? `: ${body.error_description}` : '.'
        throw new ZpanOAuthError(`ZPan refused to register Airkino (HTTP ${response.status})${detail}`)
      }
      const clientId = body?.client_id
      const clientSecret = body?.client_secret
      if (typeof clientId !== 'string' || !clientId || typeof clientSecret !== 'string' || !clientSecret) {
        throw new ZpanOAuthError('ZPan registered Airkino without a client ID and a client secret.')
      }
      return { clientId, clientSecret }
    },

    async authorizationUrl(endpoint, input) {
      const { authorizationEndpoint } = await server(endpoint)
      const url = new URL(authorizationEndpoint)
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: input.client.clientId,
        redirect_uri: input.redirectUri,
        scope: ZPAN_OAUTH_SCOPE,
        state: input.state,
        code_challenge: input.codeChallenge,
        code_challenge_method: 'S256',
      }).toString()
      return url.toString()
    },

    redeemCode(endpoint, input) {
      return tokenRequest(endpoint, input.client, {
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: input.redirectUri,
        code_verifier: input.codeVerifier,
      })
    },

    refresh(endpoint, input) {
      return tokenRequest(endpoint, input.client, {
        grant_type: 'refresh_token',
        refresh_token: input.refreshToken,
      })
    },
  }
}

// RFC 6749 §2.3.1: the client ID and secret are form-encoded before they are joined.
function basicAuthorization(client: ZpanOAuthClient): string {
  const encode = (value: string) => encodeURIComponent(value).replace(/%20/gu, '+')
  return `Basic ${btoa(`${encode(client.clientId)}:${encode(client.clientSecret)}`)}`
}
