import type { AppConfig } from '@server/config'
import type { DpopTokenPrincipal, DpopTokenValidator } from '@server/usecases/identity'
import { DpopCredentialError } from '@server/usecases/identity'
import {
  calculateJwkThumbprint,
  createRemoteJWKSet,
  customFetch,
  decodeJwt,
  decodeProtectedHeader,
  jwtVerify,
} from 'jose'
import * as oauth from 'oauth4webapi'

const realmrootCliClientId = 'realmroot-cli'

const discoveryCache = new Map<string, { metadata: oauth.AuthorizationServer; expiresAt: number }>()
const jwksCaches = new Map<string, oauth.JWKSCacheInput>()
const accessTokenJwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

export function createDpopTokenValidator(config: AppConfig): DpopTokenValidator {
  return {
    validate(request) {
      return validateDpopRequest(config, request)
    },
  }
}

export async function validateDpopRequest(config: AppConfig, request: Request): Promise<DpopTokenPrincipal> {
  const accessToken = dpopAccessToken(request.headers.get('authorization'))
  if (!config.agentTokens) throw new DpopCredentialError('invalid_token', 'This instance accepts no Agent tokens.')
  const { issuer, allowedAlgorithms } = config.agentTokens
  const proof = request.headers.get('dpop')
  if (!proof) throw new DpopCredentialError('invalid_dpop_proof', 'A DPoP proof is required.')
  const metadata = await discover(issuer)
  try {
    const jwks = accessTokenJwks.get(issuer) ?? createAccessTokenJwks(metadata)
    accessTokenJwks.set(issuer, jwks)
    const verified = await jwtVerify(accessToken, jwks, {
      issuer: issuer,
      audience: config.resourceUrl,
      algorithms: allowedAlgorithms,
      typ: 'at+jwt',
      requiredClaims: ['sub', 'iat', 'jti', 'client_id', 'cnf', 'exp'],
    })
    const now = Math.floor(Date.now() / 1000)
    if (!Number.isInteger(verified.payload.iat) || (verified.payload.iat as number) > now + 60) {
      throw new Error('Invalid issued-at claim.')
    }
    requireDpopBinding(verified.payload.cnf)
    if (
      verified.payload.client_id !== realmrootCliClientId ||
      !verified.payload.act ||
      typeof verified.payload.act !== 'object' ||
      typeof (verified.payload.act as Record<string, unknown>).sub !== 'string' ||
      (verified.payload.act as Record<string, unknown>).iss !== issuer
    ) {
      throw new Error('Missing acting Agent subject.')
    }
  } catch (cause) {
    throw new DpopCredentialError('invalid_token', 'The access token is invalid.', { cause })
  }
  const jwksCache = jwksCaches.get(issuer) ?? {}
  jwksCaches.set(issuer, jwksCache)
  let claims: oauth.JWTAccessTokenClaims
  try {
    claims = await oauth.validateJwtAccessToken(metadata, request, config.resourceUrl, {
      requireDPoP: true,
      signingAlgorithms: allowedAlgorithms,
      [oauth.jwksCache]: jwksCache,
      [oauth.customFetch]: timedFetch,
      [oauth.allowInsecureRequests]: isLocalIssuer(issuer),
    })
  } catch (cause) {
    const kind = isDpopKeyBindingFailure(cause) ? 'invalid_token' : 'invalid_dpop_proof'
    throw new DpopCredentialError(kind, 'The DPoP credential is invalid.', { cause })
  }
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isInteger(claims.iat) || (claims.iat as number) > now + 60) {
    throw new Error('The DPoP access token has an invalid issued-at claim.')
  }
  if (
    claims.client_id !== realmrootCliClientId ||
    !claims.act ||
    typeof claims.act !== 'object' ||
    typeof (claims.act as Record<string, unknown>).sub !== 'string' ||
    (claims.act as Record<string, unknown>).iss !== issuer
  ) {
    throw new Error('The resource token omitted the acting Agent subject.')
  }
  const proofHeader = decodeProtectedHeader(proof)
  const proofClaims = decodeJwt(proof)
  if (!proofHeader.jwk || typeof proofClaims.jti !== 'string' || !Number.isInteger(proofClaims.iat)) {
    throw new Error('The validated DPoP proof omitted replay protection claims.')
  }
  return {
    issuer: claims.iss,
    subject: claims.sub,
    scopes: typeof claims.scope === 'string' ? [...new Set(claims.scope.split(' ').filter(Boolean))] : [],
    actor: { sub: (claims.act as Record<string, unknown>).sub as string },
    proofJti: proofClaims.jti,
    keyThumbprint: await calculateJwkThumbprint(proofHeader.jwk),
    replayExpiresAt: new Date(((proofClaims.iat as number) + 300) * 1000).toISOString(),
  }
}

function dpopAccessToken(authorization: string | null): string {
  const match = authorization?.match(/^([^\s]+)[\t ]+([^\t ]+)[\t ]*$/)
  if (match?.[1].toLowerCase() !== 'dpop') {
    throw new DpopCredentialError('invalid_token', 'A DPoP access token is required.')
  }
  return match[2]
}

function requireDpopBinding(confirmation: unknown): void {
  if (!confirmation || typeof confirmation !== 'object' || Array.isArray(confirmation)) {
    throw new Error('The access token confirmation claim is invalid.')
  }
  const entries = Object.entries(confirmation)
  if (entries.length !== 1 || entries[0][0] !== 'jkt' || typeof entries[0][1] !== 'string' || !entries[0][1]) {
    throw new Error('The access token must contain one jkt confirmation method.')
  }
}

function isDpopKeyBindingFailure(error: unknown): boolean {
  if (!(error instanceof oauth.OperationProcessingError)) return false
  const cause = error.cause
  return Boolean(cause && typeof cause === 'object' && (cause as Record<string, unknown>).claim === 'cnf.jkt')
}

function createAccessTokenJwks(metadata: oauth.AuthorizationServer) {
  if (!metadata.jwks_uri) throw new Error('OIDC discovery omitted jwks_uri.')
  return createRemoteJWKSet(new URL(metadata.jwks_uri), { [customFetch]: timedFetch })
}

async function discover(issuer: string): Promise<oauth.AuthorizationServer> {
  const cached = discoveryCache.get(issuer)
  if (cached && cached.expiresAt > Date.now()) return cached.metadata
  const response = await oauth.discoveryRequest(new URL(issuer), {
    [oauth.customFetch]: timedFetch,
    [oauth.allowInsecureRequests]: isLocalIssuer(issuer),
  })
  const metadata = await oauth.processDiscoveryResponse(new URL(issuer), response)
  if (!metadata.token_endpoint || !metadata.jwks_uri)
    throw new Error('OIDC discovery omitted token_endpoint or jwks_uri.')
  discoveryCache.set(issuer, { metadata, expiresAt: Date.now() + 5 * 60_000 })
  return metadata
}

async function timedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const signal = AbortSignal.any([init?.signal ?? new AbortController().signal, AbortSignal.timeout(10_000)])
  try {
    return await fetch(input, { ...init, signal })
  } catch (error) {
    throw new OidcProviderError('OIDC provider request failed.', { cause: error })
  }
}

class OidcProviderError extends Error {}

function isLocalIssuer(issuer: string): boolean {
  const url = new URL(issuer)
  return (
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.localtest.me'))
  )
}
