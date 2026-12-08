import { encryptConnectorPayload } from '@server/modules/platform/domain/connector-credentials'
import { describe, expect, it } from 'vitest'
import { base64Url, randomToken, s256CodeChallenge, unsealTransaction } from './authorization-transaction'

const SECRET = '0123456789abcdef0123456789abcdef'
const PURPOSE = 'google-drive-authorization'

describe('authorization transaction', () => {
  it('writes base64url without padding and with the URL-safe alphabet', () => {
    const encode = (text: string) => base64Url(new TextEncoder().encode(text))
    expect(encode('f')).toBe('Zg')
    expect(encode('fo')).toBe('Zm8')
    expect(encode('foo')).toBe('Zm9v')
    expect(encode('foob')).toBe('Zm9vYg')
    expect(encode('fooba')).toBe('Zm9vYmE')
    expect(base64Url(new Uint8Array([0xfb, 0xff]))).toBe('-_8')
    expect(base64Url(new Uint8Array([0xff, 0xef]))).toBe('_-8')
  })

  it('makes a fresh 32-byte token, and the S256 challenge of a verifier', async () => {
    const token = randomToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    expect(randomToken()).not.toBe(token)
    expect(await s256CodeChallenge('verifier')).toBe('iMnq5o6zALKXGivsnlom_0F5_WYda32GHkxlV7mq7hQ')
    expect(await s256CodeChallenge('another verifier')).not.toBe('iMnq5o6zALKXGivsnlom_0F5_WYda32GHkxlV7mq7hQ')
  })

  it('unseals a payload only when it is an object sealed for the purpose it is asked for', async () => {
    const transaction = { purpose: PURPOSE, state: 'state-1', expiresAt: 1_000 }
    const sealed = await encryptConnectorPayload(SECRET, transaction)
    expect(await unsealTransaction(SECRET, sealed, PURPOSE)).toEqual(transaction)
    expect(await unsealTransaction(SECRET, sealed, 'zpan-authorization')).toBeNull()

    for (const value of ['text', 42, '', null, [1, 2]]) {
      const other = await encryptConnectorPayload(SECRET, value)
      expect(await unsealTransaction(SECRET, other, PURPOSE)).toBeNull()
    }
    expect(await unsealTransaction(SECRET, 'not-a-sealed-payload', PURPOSE)).toBeNull()
  })
})
