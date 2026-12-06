import { createSecretSealer } from '@server/modules/platform/usecases/secret-sealer'
import { createStoredFileAccessCache } from '@server/modules/storage/gateways/stored-file-access-cache'
import { describe, expect, it } from 'vitest'

const sealer = createSecretSealer(() => '0123456789abcdef0123456789abcdef')

describe('the stored file access cache on the Workers runtime', () => {
  it('lets another isolate in the data center reuse an opened file [spec: stremio/cached-stream-reread]', async () => {
    const cache = (caches as unknown as { default: Cache }).default
    const key = `storage-1\u0000${crypto.randomUUID()}.mkv`
    const access = { kind: 'redirect' as const, location: 'https://cdn.test/signed' }
    await createStoredFileAccessCache({ cache, sealer, memory: new Map() }).put(key, access, 600)
    // A new isolate starts with empty memory: only the data center's cache can answer it.
    expect(await createStoredFileAccessCache({ cache, sealer, memory: new Map() }).get(key)).toEqual(access)
  })
})
