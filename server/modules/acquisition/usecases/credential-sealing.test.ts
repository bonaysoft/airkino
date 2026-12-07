import { describe, expect, it } from 'vitest'
import { sealStoredCredentials } from './credential-sealing'

describe('sealStoredCredentials', () => {
  it('seals the downloaders and the indexers and counts each', async () => {
    const result = await sealStoredCredentials({
      downloadersRepo: { sealUnsealedCredentials: async () => 2 },
      indexersRepo: { sealUnsealedCredentials: async () => 3 },
    })
    expect(result).toEqual({ downloaders: 2, indexers: 3 })
  })
})
