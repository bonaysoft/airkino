import { describe, expect, it } from 'vitest'
import {
  ConnectorCredentialsUnreadableError,
  decryptConnectorCredentials,
  encryptConnectorCredentials,
  isSealedPayload,
} from './connector-credentials'

const secret = 'test-connector-secret-with-at-least-32-characters'

describe('connector credentials', () => {
  it('tells a sealed payload from plaintext JSON', async () => {
    expect(isSealedPayload(await encryptConnectorCredentials(secret, ['a=b']))).toBe(true)
    expect(isSealedPayload('{"username":"admin"}')).toBe(false)
  })

  it('round-trips encrypted cookie values without exposing plaintext', async () => {
    const cookies = ['MUSIC_U=session-value', '__csrf=csrf-value']
    const encrypted = await encryptConnectorCredentials(secret, cookies)

    expect(encrypted).toMatch(/^v1\./)
    expect(encrypted).not.toContain('session-value')
    await expect(decryptConnectorCredentials(secret, encrypted)).resolves.toEqual(cookies)
  })

  it('rejects tampered credential envelopes', async () => {
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=session-value'])
    const tampered = `${encrypted.slice(0, -2)}aa`

    await expect(decryptConnectorCredentials(secret, tampered)).rejects.toBeInstanceOf(
      ConnectorCredentialsUnreadableError,
    )
  })

  it('says credentials sealed with another secret cannot be read', async () => {
    const encrypted = await encryptConnectorCredentials(secret, ['MUSIC_U=session-value'])
    await expect(
      decryptConnectorCredentials('another-connector-secret-of-32-characters', encrypted),
    ).rejects.toBeInstanceOf(ConnectorCredentialsUnreadableError)
  })

  it('requires an independent secret with at least 32 characters', async () => {
    await expect(encryptConnectorCredentials('too-short', [])).rejects.toThrow(
      'The connector credentials secret must be at least 32 characters.',
    )
  })
})
