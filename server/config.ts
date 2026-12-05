import type { Env } from './env'

export interface ResourceConfig {
  appOrigin: string
  resourceUrl: string
}

export interface AppConfig extends ResourceConfig {
  /** AIRMETA_ORIGIN: tests only, to stand AirMeta in; deployments always read the built-in origin. */
  metadataOrigin?: string
  /**
   * AIRMETA_LISTING_CACHE=off: tests only, so a stand-in AirMeta's providers count from its first
   * read, not after a listing an earlier test left cached expires.
   */
  metadataListingCache?: false
  /** CLOUD_ORIGIN: tests only, to stand the cloud in; deployments always use the built-in origin. */
  cloudOrigin?: string
  /** authSecret: signs account session cookies. */
  authSecret: string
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

export function readConfig(env: Env): AppConfig {
  const { appOrigin, resourceUrl } = readResourceConfig(env)
  const authSecret = required(env.authSecret, 'authSecret')
  if (authSecret.length < 32) throw new Error('The session secret must be at least 32 characters.')
  return {
    appOrigin,
    resourceUrl,
    authSecret,
    ...(env.AIRMETA_ORIGIN?.trim() ? { metadataOrigin: parseOrigin(env.AIRMETA_ORIGIN.trim(), 'AIRMETA_ORIGIN') } : {}),
    ...(env.AIRMETA_LISTING_CACHE?.trim() === 'off' ? { metadataListingCache: false as const } : {}),
    ...(env.CLOUD_ORIGIN?.trim() ? { cloudOrigin: parseOrigin(env.CLOUD_ORIGIN.trim(), 'CLOUD_ORIGIN') } : {}),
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

function requireSecureUrl(url: URL, name: string) {
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.localtest.me')
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error(`${name} must use HTTPS except in an explicit local environment.`)
  }
}
