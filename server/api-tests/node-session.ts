import { hashSecret } from '@server/usecases/identity'
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { expect } from 'vitest'

/** Sends a request to the app under test, signed in by `cookie` when given. */
export type ApiFetch = (path: string, init?: RequestInit & { cookie?: string }) => Response | Promise<Response>

export interface NodeKey {
  privateKey: CryptoKey
  publicJwk: { kty: 'OKP'; crv: 'Ed25519'; x: string }
  thumbprint: string
}

export async function nodeKey(): Promise<NodeKey> {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' })
  const { kty, crv, x } = await exportJWK(publicKey)
  const publicJwk = { kty: kty as 'OKP', crv: crv as 'Ed25519', x: x as string }
  return { privateKey, publicJwk, thumbprint: await calculateJwkThumbprint(publicJwk) }
}

/** A DPoP proof by the node key for one request. */
export function nodeProof(key: NodeKey, method: string, url: string, iat = Math.floor(Date.now() / 1000)) {
  return new SignJWT({ htm: method, htu: url, jti: crypto.randomUUID(), iat })
    .setProtectedHeader({ typ: 'dpop+jwt', alg: 'EdDSA', jwk: key.publicJwk })
    .sign(key.privateKey)
}

/**
 * Joins a new node to the downloader with a join code issued by the
 * administrator, then opens its session. Returns the session response.
 */
export async function connectNode(
  apiFetch: ApiFetch,
  adminCookie: string,
  downloaderId: string,
  origin = 'https://airkino.test',
): Promise<Response> {
  const issued = await apiFetch(`/api/downloaders/${downloaderId}/join-codes`, { method: 'POST', cookie: adminCookie })
  expect(issued.status).toBe(201)
  const { joinCode } = (await issued.json()) as { joinCode: string }
  const key = await nodeKey()
  const joined = await apiFetch('/api/downloaders/joins', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      DPoP: await nodeProof(key, 'POST', `${origin}/api/downloaders/joins`),
    },
    body: JSON.stringify({ joinCode, nodePublicKey: key.publicJwk }),
  })
  expect(joined.status).toBe(201)
  const sessionPath = `/api/downloaders/${downloaderId}/session`
  return apiFetch(sessionPath, {
    headers: { Upgrade: 'websocket', DPoP: await nodeProof(key, 'GET', `${origin}${sessionPath}`) },
  })
}

/**
 * Gives the downloader an agent token as the removed token endpoint issued it
 * before node keys, and returns the token.
 */
export async function seedLegacyAgentToken(db: D1Database, downloaderId: string): Promise<string> {
  const token = `airkino_agt_${crypto.randomUUID().replaceAll('-', '')}`
  await db
    .prepare('UPDATE downloaders SET credentials_json = ? WHERE id = ?')
    .bind(
      JSON.stringify({
        tokenHash: await hashSecret(token),
        tokenPrefix: token.slice(0, 'airkino_agt_'.length + 6),
        tokenIssuedAt: '2026-11-01T00:00:00.000Z',
      }),
      downloaderId,
    )
    .run()
  return token
}
