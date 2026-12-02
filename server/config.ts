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
  /** AIRMETA_ORIGIN: tests only, to stand AirMeta in; deployments always read the built-in origin. */
  metadataOrigin?: string
  /** CHARTER_ORIGIN: tests only, to stand Charter in; deployments always use the built-in origin. */
  charterOrigin?: string
  /** authSecret: signs account session cookies. */
  authSecret: string
  /** OIDC_ISSUER: the authorization server whose DPoP access tokens Agents present (ADR 0001). */
  agentTokens?: { issuer: string; allowedAlgorithms: string[] }
}

export function readResourceConfig(env: Pick<Env, 'PUBLIC_APP_ORIGIN'>): ResourceConfig {
  const value = env.PUBLIC_APP_ORIGIN?.trim()
  if (!value) {
    throw new Error(
      'The site origin is not known yet: set it in Admin › Instance, set PUBLIC_APP_ORIGIN, or open the site once.',
    )
  }
  const appOrigin = parseOrigin(value, 'PUBLIC_APP_ORIGIN')
  return { appOrigin, resourceUrl: `${appOrigin}/api` }
}

/** A site origin as an administrator or a request gives it; throws when it is not a usable origin. */
export function parseSiteOrigin(value: string): string {
  return parseOrigin(value.trim(), 'The site origin')
}

export function readOpenApiConfig(env: Pick<Env, 'PUBLIC_APP_ORIGIN' | 'OIDC_ISSUER'>) {
  const { resourceUrl } = readResourceConfig(env)
  const issuer = env.OIDC_ISSUER?.trim()
  return { resourceUrl, oidc: issuer ? { issuer: parseIssuer(issuer) } : undefined }
}

export function readConfig(env: Env): AppConfig {
  const { appOrigin, resourceUrl } = readResourceConfig(env)
  const authSecret = required(env.authSecret, 'authSecret')
  if (authSecret.length < 32) throw new Error('The session secret must be at least 32 characters.')
  const issuer = env.OIDC_ISSUER?.trim()
  return {
    appOrigin,
    resourceUrl,
    authSecret,
    ...(issuer
      ? { agentTokens: { issuer: parseIssuer(issuer), allowedAlgorithms: [...ASYMMETRIC_JWT_ALGORITHMS] } }
      : {}),
    ...(env.AIRMETA_ORIGIN?.trim() ? { metadataOrigin: parseOrigin(env.AIRMETA_ORIGIN.trim(), 'AIRMETA_ORIGIN') } : {}),
    ...(env.CHARTER_ORIGIN?.trim() ? { charterOrigin: parseOrigin(env.CHARTER_ORIGIN.trim(), 'CHARTER_ORIGIN') } : {}),
  }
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
