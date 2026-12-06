import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import { ResourceUnavailableError } from '@server/kernel/errors'
import type { StorageCredentialsInput } from '@shared/types'
import type { Deps } from './deps'
import { type StorageSession, ZpanGrantError, type ZpanOAuth, type ZpanOAuthClient } from './ports'

// ZPan is a standard OAuth 2.0 authorization server (saltbo/zpan#891). Airkino registers itself
// with each ZPan dynamically, the user approves one workspace with the authorization code flow
// and PKCE, and the storage keeps the refresh token. ZPan rotates the refresh token on every use,
// so a refresh runs under a lease and saves the new one at once.

/** How long the user has to approve Airkino in ZPan. */
const AUTHORIZATION_TTL_MS = 10 * 60 * 1000
/** How long an approved authorization waits for the storage form to be saved. */
const GRANT_TTL_MS = 60 * 60 * 1000
/** An access token this close to expiry is refreshed instead. */
const EXPIRY_MARGIN_MS = 60 * 1000
const REFRESH_LEASE_MS = 30 * 1000
const REFRESH_WAIT_MS = 250
const REFRESH_ATTEMPTS = 40

/** The pending authorization, sealed in a cookie between the redirect to ZPan and its callback. */
interface ZpanAuthorizationTransaction {
  purpose: 'zpan-authorization'
  endpoint: string
  client: ZpanOAuthClient
  state: string
  codeVerifier: string
  expiresAt: number
}

/** An approved authorization, sealed for the storage form to submit as `credentials.authorization`. */
interface ZpanGrant {
  purpose: 'zpan-grant'
  endpoint: string
  client: ZpanOAuthClient
  refreshToken: string
  expiresAt: number
}

export class ZpanAuthorizationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ZpanAuthorizationError'
  }
}

/** The ZPan origin a storage endpoint names; throws when it is not an http(s) URL. */
export function zpanOrigin(endpoint: string): string {
  let url: URL
  try {
    url = new URL(endpoint.trim())
  } catch {
    throw new ZpanAuthorizationError('The ZPan address must be a URL, such as https://drive.zpan.space.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ZpanAuthorizationError('The ZPan address must be an http or https URL.')
  }
  return url.origin
}

export async function startZpanAuthorization(
  deps: Pick<Deps, 'zpanOAuth'>,
  secret: string,
  input: { endpoint: string; redirectUri: string },
  now = Date.now(),
): Promise<{ authorizationUrl: string; transaction: string; expiresAt: number }> {
  const oauth = requireZpanOAuth(deps)
  const endpoint = zpanOrigin(input.endpoint)
  const client = await oauth.register(endpoint, input.redirectUri)
  const state = randomToken()
  const codeVerifier = randomToken()
  const authorizationUrl = await oauth.authorizationUrl(endpoint, {
    client,
    redirectUri: input.redirectUri,
    state,
    codeChallenge: await s256(codeVerifier),
  })
  const expiresAt = now + AUTHORIZATION_TTL_MS
  const transaction: ZpanAuthorizationTransaction = {
    purpose: 'zpan-authorization',
    endpoint,
    client,
    state,
    codeVerifier,
    expiresAt,
  }
  return { authorizationUrl, transaction: await encryptConnectorPayload(secret, transaction), expiresAt }
}

/** Redeems the code ZPan sent back, and seals the grant for the storage form. */
export async function completeZpanAuthorization(
  deps: Pick<Deps, 'zpanOAuth'>,
  secret: string,
  input: {
    transaction: string | undefined
    state: string | undefined
    code: string | undefined
    error: string | undefined
    errorDescription: string | undefined
    redirectUri: string
  },
  now = Date.now(),
): Promise<{ endpoint: string; authorization: string }> {
  const oauth = requireZpanOAuth(deps)
  const transaction = input.transaction
    ? await unseal<ZpanAuthorizationTransaction>(secret, input.transaction, 'zpan-authorization')
    : null
  if (!transaction || transaction.expiresAt < now) {
    throw new ZpanAuthorizationError('The ZPan authorization expired or was started elsewhere; start it again.')
  }
  if (!input.state || input.state !== transaction.state) {
    throw new ZpanAuthorizationError('The ZPan authorization does not match the one Airkino started; start it again.')
  }
  if (input.error) {
    throw new ZpanAuthorizationError(
      input.error === 'access_denied'
        ? 'The authorization was declined in ZPan.'
        : `ZPan did not authorize Airkino (${input.error})${input.errorDescription ? `: ${input.errorDescription}` : '.'}`,
    )
  }
  if (!input.code) throw new ZpanAuthorizationError('ZPan returned no authorization code.')
  const tokens = await oauth.redeemCode(transaction.endpoint, {
    client: transaction.client,
    code: input.code,
    redirectUri: input.redirectUri,
    codeVerifier: transaction.codeVerifier,
  })
  const grant: ZpanGrant = {
    purpose: 'zpan-grant',
    endpoint: transaction.endpoint,
    client: transaction.client,
    refreshToken: tokens.refreshToken,
    expiresAt: now + GRANT_TTL_MS,
  }
  return { endpoint: transaction.endpoint, authorization: await encryptConnectorPayload(secret, grant) }
}

/** The credentials a ZPan storage stores for a sealed grant, once the grant is for its endpoint. */
export async function redeemZpanGrant(
  secret: string,
  authorization: string,
  endpoint: string,
  now = Date.now(),
): Promise<StorageCredentialsInput> {
  const grant = await unseal<ZpanGrant>(secret, authorization, 'zpan-grant')
  if (!grant || grant.expiresAt < now) {
    throw new ZpanAuthorizationError('The ZPan authorization expired; authorize the storage again.')
  }
  if (grant.endpoint !== zpanOrigin(endpoint)) {
    throw new ZpanAuthorizationError(`The ZPan authorization is for ${grant.endpoint}, not ${zpanOrigin(endpoint)}.`)
  }
  return { clientId: grant.client.clientId, clientSecret: grant.client.clientSecret, refreshToken: grant.refreshToken }
}

const cachedAccessTokens = new Map<string, { accessToken: string; expiresAt: number }>()
const pendingRefreshes = new Map<string, Promise<string>>()

/** The session that hands the ZPan gateway an access token for a storage. */
export function createZpanSession(
  deps: Pick<Deps, 'zpanOAuth' | 'storagesRepo' | 'dispatchLanesRepo'>,
  secret: string,
  storageId: string,
  credentials: StorageCredentialsInput,
): StorageSession {
  // A new authorization registers a new client, so its tokens never mix with the old one's.
  const key = `${storageId}\u0000${credentials.clientId ?? ''}`
  return {
    async accessToken() {
      const cached = cachedAccessTokens.get(key)
      if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return cached.accessToken
      let pending = pendingRefreshes.get(key)
      if (!pending) {
        pending = refreshZpanSession(deps, secret, storageId).finally(() => pendingRefreshes.delete(key))
        pendingRefreshes.set(key, pending)
      }
      return pending
    },
    invalidate() {
      cachedAccessTokens.delete(key)
    },
  }
}

/** Keeps every ZPan storage's refresh token from lapsing while nothing uses the storage. */
export async function refreshZpanSessions(
  deps: Pick<Deps, 'zpanOAuth' | 'storagesRepo' | 'dispatchLanesRepo'>,
  secret: string,
): Promise<void> {
  if (!deps.storagesRepo || !deps.zpanOAuth) return
  const storages = (await deps.storagesRepo.listEnabled()).filter((record) => record.kind === 'zpan')
  for (const storage of storages) {
    try {
      await refreshZpanSession(deps, secret, storage.id)
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'storage.zpan.refresh.failed',
          storageId: storage.id,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
          message: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }
}

/**
 * Redeems the stored refresh token and saves the one ZPan rotates in, under a lease so two
 * isolates never redeem the same token. Always reads the stored token inside the lease: another
 * isolate may have rotated it.
 */
async function refreshZpanSession(
  deps: Pick<Deps, 'zpanOAuth' | 'storagesRepo' | 'dispatchLanesRepo'>,
  secret: string,
  storageId: string,
): Promise<string> {
  const oauth = requireZpanOAuth(deps)
  const repo = deps.storagesRepo
  if (!repo) throw new ResourceUnavailableError('Storage repository is not configured.')
  const laneKey = `storage-session:${storageId}`
  for (let attempt = 0; attempt < REFRESH_ATTEMPTS; attempt += 1) {
    const owner = crypto.randomUUID()
    const startedAt = Date.now()
    const lease = await deps.dispatchLanesRepo.acquire(
      laneKey,
      owner,
      new Date(startedAt).toISOString(),
      new Date(startedAt + REFRESH_LEASE_MS).toISOString(),
    )
    if (!lease.acquired) {
      await new Promise((resolve) => setTimeout(resolve, REFRESH_WAIT_MS))
      continue
    }
    try {
      const record = await repo.get(storageId)
      if (!record) throw new ZpanAuthorizationError('The ZPan storage no longer exists.')
      const stored = (await decryptConnectorPayload(secret, record.credentialsEncrypted)) as StorageCredentialsInput
      const { clientId, clientSecret, refreshToken } = stored
      if (!clientId || !clientSecret || !refreshToken) {
        throw new ZpanAuthorizationError('The ZPan storage is not authorized; authorize it again in Admin › Storages.')
      }
      let tokens: Awaited<ReturnType<ZpanOAuth['refresh']>>
      try {
        tokens = await oauth.refresh(record.endpoint, { client: { clientId, clientSecret }, refreshToken })
      } catch (error) {
        if (error instanceof ZpanGrantError) {
          throw new ZpanAuthorizationError(
            'ZPan no longer accepts Airkino’s authorization; authorize the storage again in Admin › Storages.',
            { cause: error },
          )
        }
        throw error
      }
      await repo.saveCredentials(
        storageId,
        await encryptConnectorPayload(secret, { ...stored, refreshToken: tokens.refreshToken }),
      )
      cachedAccessTokens.set(`${storageId}\u0000${clientId}`, {
        accessToken: tokens.accessToken,
        expiresAt: tokens.expiresAt,
      })
      return tokens.accessToken
    } finally {
      const releasedAt = new Date().toISOString()
      await deps.dispatchLanesRepo.release(laneKey, owner, releasedAt, releasedAt)
    }
  }
  throw new ZpanAuthorizationError('Another request is still refreshing the ZPan session; try again shortly.')
}

function requireZpanOAuth(deps: Pick<Deps, 'zpanOAuth'>): ZpanOAuth {
  if (!deps.zpanOAuth) throw new ResourceUnavailableError('ZPan OAuth is not configured.')
  return deps.zpanOAuth
}

async function unseal<T extends { purpose: string }>(
  secret: string,
  sealed: string,
  purpose: T['purpose'],
): Promise<T | null> {
  try {
    const value = (await decryptConnectorPayload(secret, sealed)) as T | null
    return value && typeof value === 'object' && value.purpose === purpose ? value : null
  } catch {
    return null
  }
}

function randomToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)))
}

async function s256(verifier: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '')
}
