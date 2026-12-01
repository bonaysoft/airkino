import { InvalidNodeProofError } from '@server/usecases/ports'
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'
import { createNodeProofVerifier } from './node-proof'

const NOW = Date.parse('2026-12-01T00:00:00.000Z')
const URL_HTTPS = 'https://airkino.test/api/downloaders/dl-1/session'

async function key() {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true })
  const jwk = await exportJWK(publicKey)
  return { privateKey, jwk, privateJwk: await exportJWK(privateKey) }
}

async function sign(
  signer: Awaited<ReturnType<typeof key>>,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {},
) {
  return new SignJWT(claims)
    .setProtectedHeader({ typ: 'dpop+jwt', alg: 'EdDSA', jwk: signer.jwk, ...header })
    .sign(signer.privateKey)
}

const verifier = createNodeProofVerifier(() => NOW)
const iat = NOW / 1000
const request = { method: 'GET', url: URL_HTTPS }

describe('createNodeProofVerifier', () => {
  it('accepts a proof by the embedded Ed25519 key for the request, with a wss htu written as https', async () => {
    const signer = await key()
    for (const htu of [URL_HTTPS, 'wss://airkino.test/api/downloaders/dl-1/session', `${URL_HTTPS}?x=1#y`]) {
      const proof = await sign(signer, { htm: 'GET', htu, jti: 'jti-1', iat: iat - 30 })
      expect(await verifier.verify(proof, request)).toEqual({
        publicKey: { kty: 'OKP', crv: 'Ed25519', x: signer.jwk.x },
        keyThumbprint: await calculateJwkThumbprint(signer.jwk),
        jti: 'jti-1',
        iat: iat - 30,
      })
    }
    const plain = await sign(signer, { htm: 'GET', htu: 'http://localhost:8787/s', jti: 'j', iat })
    expect(await verifier.verify(plain, { method: 'get', url: 'ws://localhost:8787/s' })).toMatchObject({ jti: 'j' })
  })

  it('refuses a missing, malformed, mis-signed, stale or misdirected proof', async () => {
    const signer = await key()
    const other = await key()
    const good = { htm: 'GET', htu: URL_HTTPS, jti: 'jti', iat }
    const refused = [
      undefined,
      'not-a-jwt',
      await sign(signer, good, { typ: 'JWT' }),
      await sign(signer, good, { jwk: signer.privateJwk }),
      await sign(signer, good, { jwk: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' } }),
      await sign(signer, good, { jwk: other.jwk }),
      await sign(signer, { ...good, jti: undefined }),
      await sign(signer, { ...good, iat: iat - 61 }),
      await sign(signer, { ...good, iat: iat + 61 }),
      await sign(signer, { ...good, htm: 'POST' }),
      await sign(signer, { ...good, htu: 'https://airkino.test/api/downloaders/dl-2/session' }),
      await sign(signer, { ...good, htu: 'not a url' }),
    ]
    for (const proof of refused) {
      await expect(verifier.verify(proof, request)).rejects.toBeInstanceOf(InvalidNodeProofError)
    }
  })

  it('uses the system clock by default', async () => {
    const signer = await key()
    const proof = await sign(signer, { htm: 'GET', htu: URL_HTTPS, jti: 'j', iat: Math.floor(Date.now() / 1000) })
    expect(await createNodeProofVerifier().verify(proof, request)).toMatchObject({ jti: 'j' })
  })
})
