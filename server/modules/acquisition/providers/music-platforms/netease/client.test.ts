import { createCipheriv, generateKeyPairSync } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { BodyTooLargeError } from '@server/kernel/bounded-body'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ensureAnonymousSession, MAX_XEAPI_RESPONSE_BYTES } from './client'
import { signXeapi } from './crypto'

const XEAPI_STATIC_KEY = Buffer.from('ab1d5a430f6bb04a3f01e81ddd72bd916d5ce591248ac128714806d7f8fb1b84', 'hex')

function aesEcb(key: string | Buffer, plaintext: Buffer): Buffer {
  const cipher = createCipheriv(`aes-${Buffer.byteLength(key) * 8}-ecb`, key, new Uint8Array(0))
  return Buffer.concat([cipher.update(plaintext), cipher.final()])
}

function publicKeyAnswer(request: RequestInit): Response {
  const form = new URLSearchParams(String(request.body))
  const timestamp = String(Date.now())
  const { publicKey } = generateKeyPairSync('x25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
  const key = JSON.stringify({ publicKey: raw, sk: 'sk', version: '1' })
  return Response.json({
    code: 200,
    data: {
      encryptedData: aesEcb(XEAPI_STATIC_KEY, Buffer.from(key)).toString('base64'),
      signature: signXeapi(timestamp, form.get('nonce') ?? ''),
      timestamp,
    },
  })
}

function registerWith(answer: (body: Uint8Array<ArrayBuffer>) => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes('/security/key/get')) return publicKeyAnswer(init)
      return answer(new Uint8Array(aesEcb('e82ckenh8dichen8', gzipSync(JSON.stringify({ code: 200 })))))
    }),
  )
}

describe('ensureAnonymousSession', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('registers an anonymous device and keeps the session cookie it is given', async () => {
    registerWith((body) => new Response(body, { headers: { 'Set-Cookie': 'MUSIC_A=anon; Path=/' } }))
    const cookies = await ensureAnonymousSession(['deviceId=device-1'])
    expect(cookies).toContain('MUSIC_A=anon')
  })

  it('refuses a registration answer larger than the cap', async () => {
    registerWith((body) => new Response(body, { headers: { 'Content-Length': String(MAX_XEAPI_RESPONSE_BYTES + 1) } }))
    await expect(ensureAnonymousSession(['deviceId=device-1'])).rejects.toBeInstanceOf(BodyTooLargeError)
  })
})
