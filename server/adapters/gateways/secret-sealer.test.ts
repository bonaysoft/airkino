import { describe, expect, it } from 'vitest'
import { createSecretSealer } from './secret-sealer'

const SECRET = '0123456789abcdef0123456789abcdef'

describe('createSecretSealer', () => {
  it('seals with AES-GCM so the value is not readable, and opens it again', async () => {
    const sealer = createSecretSealer(() => SECRET)
    const envelope = await sealer.seal({ botToken: '123456:ABCDEF' })
    expect(envelope).toMatch(/^v1\./)
    expect(envelope).not.toContain('ABCDEF')
    expect(await sealer.open(envelope)).toEqual({ botToken: '123456:ABCDEF' })
    await expect(createSecretSealer(() => `${SECRET}-other`).open(envelope)).rejects.toThrow()
  })

  it('reads the secret only when used, and refuses one that is too short', async () => {
    const sealer = createSecretSealer(() => 'short')
    await expect(sealer.seal('x')).rejects.toThrow(/CONNECTOR_CREDENTIALS_SECRET/)
  })
})
