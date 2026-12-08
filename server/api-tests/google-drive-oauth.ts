import { expect } from 'vitest'

const TOKEN_ORIGIN = 'https://oauth2.googleapis.com'
const DRIVE_ORIGIN = 'https://www.googleapis.com'
const ACCOUNT = 'owner@example.test'

export const GOOGLE_CLIENT = { clientId: 'google-client-id', clientSecret: 'google-client-secret' }

export function createMockGoogleDrive() {
  const codes = new Map<string, { clientId: string; challenge: string; redirectUri: string }>()
  const refreshTokens = new Set<string>()
  const accessTokens = new Set<string>()
  let issued = 0

  function issue() {
    issued += 1
    const refreshToken = `google-refresh-${issued}`
    const accessToken = `google-access-${issued}`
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
    approvedAccounts: 0,
    revokeAll() {
      refreshTokens.clear()
      accessTokens.clear()
    },
    approve(authorizationUrl: string): string {
      const url = new URL(authorizationUrl)
      expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth')
      expect(url.searchParams.get('client_id')).toBe(GOOGLE_CLIENT.clientId)
      expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive')
      expect(url.searchParams.get('access_type')).toBe('offline')
      expect(url.searchParams.get('prompt')).toBe('consent')
      expect(url.searchParams.get('code_challenge_method')).toBe('S256')
      const code = `google-code-${codes.size + 1}`
      codes.set(code, {
        clientId: url.searchParams.get('client_id') ?? '',
        challenge: url.searchParams.get('code_challenge') ?? '',
        redirectUri: url.searchParams.get('redirect_uri') ?? '',
      })
      const callback = new URL(url.searchParams.get('redirect_uri') ?? '')
      callback.searchParams.set('code', code)
      callback.searchParams.set('state', url.searchParams.get('state') ?? '')
      return `${callback.pathname}${callback.search}`
    },
    async handle(request: Request): Promise<Response | undefined> {
      const url = new URL(request.url)
      if (url.origin === TOKEN_ORIGIN && url.pathname === '/token' && request.method === 'POST') {
        const form = new URLSearchParams(await request.text())
        if (
          form.get('client_id') !== GOOGLE_CLIENT.clientId ||
          form.get('client_secret') !== GOOGLE_CLIENT.clientSecret
        ) {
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
            code.redirectUri !== form.get('redirect_uri')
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
      if (url.origin === DRIVE_ORIGIN) {
        const token = bearer(request)
        if (!token || !accessTokens.has(token)) return new Response('Unauthorized', { status: 401 })
        if (url.pathname === '/drive/v3/about') {
          return Response.json({
            user: { emailAddress: ACCOUNT },
            storageQuota: { limit: '1000000', usage: '4000' },
          })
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
