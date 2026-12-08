import { type GoogleDriveOAuth, GoogleDriveOAuthError } from '../ports'

const AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const ABOUT_ENDPOINT = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)'
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'

export function createGoogleDriveOAuth(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): GoogleDriveOAuth {
  return {
    authorizationUrl(input) {
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: input.clientId,
        redirect_uri: input.redirectUri,
        scope: GOOGLE_DRIVE_SCOPE,
        access_type: 'offline',
        prompt: 'consent',
        include_granted_scopes: 'true',
        state: input.state,
        code_challenge: input.codeChallenge,
        code_challenge_method: 'S256',
      }).toString()
      return `${AUTHORIZATION_ENDPOINT}?${query}`
    },

    async redeemCode(input) {
      const response = await fetchImpl(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: input.code,
          client_id: input.clientId,
          client_secret: input.clientSecret,
          redirect_uri: input.redirectUri,
          code_verifier: input.codeVerifier,
        }).toString(),
      })
      const tokens = (await response.json().catch(() => null)) as Record<string, unknown> | null
      if (!response.ok) {
        const error = typeof tokens?.error === 'string' ? tokens.error : null
        const description = typeof tokens?.error_description === 'string' ? tokens.error_description : null
        throw new GoogleDriveOAuthError(
          `Google refused the sign-in (HTTP ${response.status}${error ? `, ${error}` : ''})${description ? `: ${description}` : '.'}`,
        )
      }
      const refreshToken = tokens?.refresh_token
      const accessToken = tokens?.access_token
      if (typeof refreshToken !== 'string' || !refreshToken) {
        throw new GoogleDriveOAuthError('Google answered the sign-in without a refresh token.')
      }
      if (typeof accessToken !== 'string' || !accessToken) {
        throw new GoogleDriveOAuthError('Google answered the sign-in without an access token.')
      }
      return { refreshToken, account: await readAccount(fetchImpl, accessToken) }
    },
  }
}

async function readAccount(fetchImpl: typeof fetch, accessToken: string): Promise<string | null> {
  const response = await fetchImpl(ABOUT_ENDPOINT, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!response.ok) {
    throw new GoogleDriveOAuthError(`Google Drive did not answer for the authorized account (HTTP ${response.status}).`)
  }
  const body = (await response.json().catch(() => null)) as { user?: { emailAddress?: unknown } } | null
  const email = body?.user?.emailAddress
  return typeof email === 'string' && email ? email : null
}
