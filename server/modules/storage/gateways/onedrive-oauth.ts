import { type OneDriveOAuth, OneDriveOAuthError } from '../ports'

const DEFAULT_TENANT_ID = 'common'
const DEFAULT_GRAPH_ENDPOINT = 'https://graph.microsoft.com'
const SCOPE = 'https://graph.microsoft.com/Files.ReadWrite offline_access'
const ACCOUNT_PATH = '/v1.0/me?$select=mail,userPrincipalName'

export function createOneDriveOAuth(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): OneDriveOAuth {
  return {
    authorizationUrl(input) {
      const query = new URLSearchParams({
        client_id: input.clientId,
        response_type: 'code',
        redirect_uri: input.redirectUri,
        response_mode: 'query',
        scope: SCOPE,
        state: input.state,
        code_challenge: input.codeChallenge,
        code_challenge_method: 'S256',
      }).toString()
      return `${microsoftIdentityBaseUrl(input.tenantId)}/oauth2/v2.0/authorize?${query}`
    },

    async redeemCode(input) {
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: input.clientId,
        code: input.code,
        redirect_uri: input.redirectUri,
        code_verifier: input.codeVerifier,
        scope: SCOPE,
      })
      if (input.clientSecret) form.set('client_secret', input.clientSecret)
      const response = await fetchImpl(`${microsoftIdentityBaseUrl(input.tenantId)}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: form.toString(),
      })
      const tokens = (await response.json().catch(() => null)) as Record<string, unknown> | null
      if (!response.ok) {
        const error = typeof tokens?.error === 'string' ? tokens.error : null
        const description = typeof tokens?.error_description === 'string' ? tokens.error_description : null
        throw new OneDriveOAuthError(
          `Microsoft refused the sign-in (HTTP ${response.status}${error ? `, ${error}` : ''})${description ? `: ${description}` : '.'}`,
        )
      }
      const refreshToken = tokens?.refresh_token
      const accessToken = tokens?.access_token
      if (typeof refreshToken !== 'string' || !refreshToken) {
        throw new OneDriveOAuthError('Microsoft answered the sign-in without a refresh token.')
      }
      if (typeof accessToken !== 'string' || !accessToken) {
        throw new OneDriveOAuthError('Microsoft answered the sign-in without an access token.')
      }
      return { refreshToken, account: await readAccount(fetchImpl, accessToken) }
    },
  }
}

async function readAccount(fetchImpl: typeof fetch, accessToken: string): Promise<string | null> {
  const response = await fetchImpl(`${DEFAULT_GRAPH_ENDPOINT}${ACCOUNT_PATH}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    throw new OneDriveOAuthError(`Microsoft Graph did not answer for the authorized account (HTTP ${response.status}).`)
  }
  const body = (await response.json().catch(() => null)) as { mail?: unknown; userPrincipalName?: unknown } | null
  const account = body?.mail ?? body?.userPrincipalName
  return typeof account === 'string' && account ? account : null
}

export function microsoftIdentityBaseUrl(tenantId: string): string {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenantId.trim() || DEFAULT_TENANT_ID)}`
}
