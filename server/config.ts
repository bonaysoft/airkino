import type { Env } from './env'

const ASYMMETRIC_JWT_ALGORITHMS = new Set([
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
])

export interface ResourceConfig {
  appOrigin: string
  resourceUrl: string
}

export interface AppConfig extends ResourceConfig {
  downloadResourceRefSecret?: string
  /** AIRMETA_ORIGIN: tests only, to stand AirMeta in; deployments always read the built-in origin. */
  metadataOrigin?: string
  /** CHARTER_URL: Charter's origin; unset, the instance registers nowhere and has no hosted download. */
  charterUrl?: string
  /** BETTER_AUTH_SECRET: signs account session cookies. */
  authSecret: string
  /** RESEND_API_KEY and MAIL_FROM; unset, password reset goes through the administrator. */
  mail?: { resendApiKey: string; from: string }
  /** OIDC_ISSUER: the authorization server whose DPoP access tokens Agents present (ADR 0001). */
  agentTokens?: { issuer: string; allowedAlgorithms: string[] }
}

export function readResourceConfig(env: Pick<Env, 'PUBLIC_APP_ORIGIN'>): ResourceConfig {
  const appOrigin = parseOrigin(required(env.PUBLIC_APP_ORIGIN, 'PUBLIC_APP_ORIGIN'), 'PUBLIC_APP_ORIGIN')
  return { appOrigin, resourceUrl: `${appOrigin}/api` }
}

export function readOpenApiConfig(env: Pick<Env, 'PUBLIC_APP_ORIGIN' | 'OIDC_ISSUER'>) {
  const { resourceUrl } = readResourceConfig(env)
  const issuer = env.OIDC_ISSUER?.trim()
  return { resourceUrl, oidc: issuer ? { issuer: parseIssuer(issuer) } : undefined }
}

export function readConfig(env: Env): AppConfig {
  const { appOrigin, resourceUrl } = readResourceConfig(env)
  const authSecret = required(env.BETTER_AUTH_SECRET, 'BETTER_AUTH_SECRET')
  if (authSecret.length < 32) throw new Error('BETTER_AUTH_SECRET must be at least 32 characters.')
  const issuer = env.OIDC_ISSUER?.trim()
  return {
    appOrigin,
    resourceUrl,
    authSecret,
    mail: readMailConfig(env),
    ...(issuer
      ? { agentTokens: { issuer: parseIssuer(issuer), allowedAlgorithms: [...ASYMMETRIC_JWT_ALGORITHMS] } }
      : {}),
    downloadResourceRefSecret: env.DOWNLOAD_RESOURCE_REF_SECRET?.trim() || undefined,
    ...(env.AIRMETA_ORIGIN?.trim() ? { metadataOrigin: parseOrigin(env.AIRMETA_ORIGIN.trim(), 'AIRMETA_ORIGIN') } : {}),
    ...(env.CHARTER_URL?.trim() ? { charterUrl: parseOrigin(env.CHARTER_URL.trim(), 'CHARTER_URL') } : {}),
  }
}

function readMailConfig(env: Pick<Env, 'RESEND_API_KEY' | 'MAIL_FROM'>): AppConfig['mail'] {
  const resendApiKey = env.RESEND_API_KEY?.trim()
  const from = env.MAIL_FROM?.trim()
  if (!resendApiKey && !from) return undefined
  if (!resendApiKey || !from) throw new Error('RESEND_API_KEY and MAIL_FROM must be set together.')
  return { resendApiKey, from }
}

function required(value: string | undefined, name: string): string {
  const result = value?.trim()
  if (!result) throw new Error(`${name} is required.`)
  return result
}

function parseOrigin(value: string, name: string): string {
  const url = new URL(value)
  if (url.href !== `${url.origin}/`) throw new Error(`${name} must be an origin without a path, query, or fragment.`)
  requireSecureUrl(url, name)
  return url.origin
}

function parseIssuer(value: string): string {
  const url = new URL(value)
  requireSecureUrl(url, 'OIDC_ISSUER')
  if (url.search || url.hash || url.username || url.password) {
    throw new Error('OIDC_ISSUER must not contain credentials, a query, or a fragment.')
  }
  return value
}

function requireSecureUrl(url: URL, name: string) {
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.localtest.me')
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error(`${name} must use HTTPS except in an explicit local environment.`)
  }
}

/** How many streams one user can have downloading for Stremio at once: STREMIO_LIVE_STREAM_LIMIT, or 2. */
export function readStremioLiveStreamLimit(env: Pick<Env, 'STREMIO_LIVE_STREAM_LIMIT'>, fallback = 2): number {
  const value = env.STREMIO_LIVE_STREAM_LIMIT?.trim()
  if (!value) return fallback
  const limit = Number(value)
  if (!Number.isInteger(limit) || limit < 1) throw new Error('STREMIO_LIVE_STREAM_LIMIT must be a positive integer.')
  return limit
}
