import { InvalidNodeProofError, type NodeProof, type NodeProofVerifier } from '@server/usecases/ports'
import type { NodePublicKey } from '@shared/types'
import { calculateJwkThumbprint, decodeProtectedHeader, importJWK, jwtVerify } from 'jose'

/** How far a proof's `iat` may be from this clock (ADR 0007). */
const IAT_SKEW_SECONDS = 60

/**
 * Verifies a standalone DPoP proof (RFC 9449 §4.3) by an Ed25519 node key: its
 * signature by the embedded key, `htm`, `htu` (a WebSocket URL compared in its
 * http(s) form), `iat` within a minute, and a `jti`. Replay is the caller's.
 */
export function createNodeProofVerifier(clock: () => number = Date.now): NodeProofVerifier {
  return {
    async verify(proof, request) {
      if (!proof) throw new InvalidNodeProofError('A DPoP proof is required.')
      let publicKey: NodePublicKey
      try {
        const header = decodeProtectedHeader(proof)
        if (header.typ !== 'dpop+jwt' || header.alg !== 'EdDSA') throw new Error('Unexpected proof header.')
        publicKey = toNodePublicKey(header.jwk)
      } catch (cause) {
        throw new InvalidNodeProofError('The DPoP proof header is invalid.', { cause })
      }
      let claims: Record<string, unknown>
      try {
        const key = await importJWK(publicKey, 'EdDSA')
        claims = (
          await jwtVerify(proof, key, {
            typ: 'dpop+jwt',
            algorithms: ['EdDSA'],
            currentDate: new Date(clock()),
          })
        ).payload
      } catch (cause) {
        throw new InvalidNodeProofError('The DPoP proof signature is invalid.', { cause })
      }
      const now = Math.floor(clock() / 1000)
      if (typeof claims.jti !== 'string' || !claims.jti) throw new InvalidNodeProofError('The DPoP proof has no jti.')
      if (typeof claims.iat !== 'number' || Math.abs(claims.iat - now) > IAT_SKEW_SECONDS) {
        throw new InvalidNodeProofError('The DPoP proof is stale or from the future.')
      }
      if (claims.htm !== request.method.toUpperCase()) {
        throw new InvalidNodeProofError('The DPoP proof is for another method.')
      }
      if (typeof claims.htu !== 'string' || httpTarget(claims.htu) !== httpTarget(request.url)) {
        throw new InvalidNodeProofError('The DPoP proof is for another URL.')
      }
      return {
        publicKey,
        keyThumbprint: await calculateJwkThumbprint(publicKey),
        jti: claims.jti,
        iat: claims.iat,
      } satisfies NodeProof
    },
  }
}

function toNodePublicKey(jwk: unknown): NodePublicKey {
  const key = jwk as Partial<NodePublicKey> & { d?: unknown }
  if (key?.kty !== 'OKP' || key.crv !== 'Ed25519' || typeof key.x !== 'string' || key.d !== undefined) {
    throw new Error('The proof key is not an Ed25519 public JWK.')
  }
  return { kty: 'OKP', crv: 'Ed25519', x: key.x }
}

/** The URL without query or fragment, with ws/wss written as http/https (ADR 0007). */
function httpTarget(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return ''
  }
  const protocol = url.protocol === 'wss:' ? 'https:' : url.protocol === 'ws:' ? 'http:' : url.protocol
  const normalized = new URL(`${protocol}//${url.host}${url.pathname}`)
  return `${normalized.origin}${normalized.pathname}`
}
