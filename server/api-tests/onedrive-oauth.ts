import { expect } from 'vitest'

const IDENTITY_ORIGIN = 'https://login.microsoftonline.com'
const GRAPH_ORIGIN = 'https://graph.microsoft.com'
const ACCOUNT = 'owner@example.test'

export const ONEDRIVE_CLIENT = { clientId: 'onedrive-client-id', clientSecret: 'onedrive-client-secret' }
export const ONEDRIVE_REDIRECT_URI = 'https://app.test/api/storages/onedrive/callback'

export function createMockOneDrive() {
  const codes = new Map<string, { clientId: string; challenge: string; redirectUri: string; tenant: string }>()
  const refreshTokens = new Set<string>()
  const accessTokens = new Set<string>()
  let issued = 0

  function issue() {
    issued += 1
    const refreshToken = `onedrive-refresh-${issued}`
    const accessToken = `onedrive-access-${issued}`
    refreshTokens.add(refreshToken)
    accessTokens.add(accessToken)
    return Response.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: 3599,
    })
  }

  function bearer(request: Request): string | undefined {
    const header = request.headers.get('Authorization') ?? ''
    return header.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined
  }

  return {
    revokeAll() {
      refreshTokens.clear()
      accessTokens.clear()
    },
    approve(authorizationUrl: string): string {
      const url = new URL(authorizationUrl)
      expect(url.origin).toBe(IDENTITY_ORIGIN)
      expect(url.pathname.endsWith('/oauth2/v2.0/authorize')).toBe(true)
      expect(url.searchParams.get('client_id')).toBe(ONEDRIVE_CLIENT.clientId)
      expect(url.searchParams.get('scope')).toBe('https://graph.microsoft.com/Files.ReadWrite offline_access')
      expect(url.searchParams.get('code_challenge_method')).toBe('S256')
      expect(url.searchParams.get('response_mode')).toBe('query')
      const code = `onedrive-code-${codes.size + 1}`
      codes.set(code, {
        clientId: url.searchParams.get('client_id') ?? '',
        challenge: url.searchParams.get('code_challenge') ?? '',
        redirectUri: url.searchParams.get('redirect_uri') ?? '',
        tenant: url.pathname.split('/')[1] ?? '',
      })
      const callback = new URL(url.searchParams.get('redirect_uri') ?? '')
      callback.searchParams.set('code', code)
      callback.searchParams.set('state', url.searchParams.get('state') ?? '')
      return `${callback.pathname}${callback.search}`
    },
    async handle(request: Request): Promise<Response | undefined> {
      const url = new URL(request.url)
      if (url.origin === IDENTITY_ORIGIN && url.pathname.endsWith('/oauth2/v2.0/token') && request.method === 'POST') {
        const tenant = url.pathname.split('/')[1] ?? ''
        const form = new URLSearchParams(await request.text())
        if (form.get('client_id') !== ONEDRIVE_CLIENT.clientId) {
          return Response.json({ error: 'invalid_client' }, { status: 401 })
        }
        if (form.get('grant_type') === 'authorization_code') {
          const code = codes.get(form.get('code') ?? '')
          codes.delete(form.get('code') ?? '')
          const challenge = base64Url(
            new Uint8Array(
              await crypto.subtle.digest('SHA-256', new TextEncoder().encode(form.get('code_verifier') ?? '')),
            ),
          )
          if (
            !code ||
            code.clientId !== form.get('client_id') ||
            code.challenge !== challenge ||
            code.redirectUri !== form.get('redirect_uri') ||
            code.tenant !== tenant
          ) {
            return Response.json({ error: 'invalid_grant' }, { status: 400 })
          }
          return issue()
        }
        if (form.get('grant_type') === 'refresh_token') {
          const refreshToken = form.get('refresh_token') ?? ''
          if (!refreshTokens.has(refreshToken)) return Response.json({ error: 'invalid_grant' }, { status: 400 })
          return issue()
        }
        return Response.json({ error: 'unsupported_grant_type' }, { status: 400 })
      }
      if (url.origin === GRAPH_ORIGIN) {
        const token = bearer(request)
        if (!token || !accessTokens.has(token)) return new Response('Unauthorized', { status: 401 })
        if (url.pathname === '/v1.0/me') {
          return Response.json({ mail: ACCOUNT, userPrincipalName: ACCOUNT })
        }
        if (url.pathname === '/v1.0/me/drive') {
          return Response.json({
            id: 'drive-1',
            driveType: 'personal',
            quota: { total: 1_000_000, used: 4_000 },
          })
        }
        if (url.pathname === '/v1.0/me/drive/root/children') {
          return Response.json({
            value: [
              { id: 'od-media', name: 'Media', folder: { childCount: 1 } },
              { id: 'od-file', name: 'readme.txt' },
            ],
          })
        }
        if (url.pathname === '/v1.0/me/drive/root:/Media:/children') {
          return Response.json({ value: [{ id: 'od-library', name: 'Library', folder: { childCount: 0 } }] })
        }
        return new Response('Not Found', { status: 404 })
      }
      return undefined
    },
  }
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '')
}
