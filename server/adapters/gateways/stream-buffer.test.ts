import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStreamBuffer } from './stream-buffer'

/** An R2 bucket kept in memory, listing at most `pageSize` keys a page. */
function memoryBucket(pageSize = 1000) {
  const objects = new Map<string, Uint8Array>()
  const bucket = {
    async put(key: string, body: ReadableStream<Uint8Array>) {
      objects.set(key, new Uint8Array(await new Response(body).arrayBuffer()))
    },
    async get(key: string, options: { range: { offset: number; length: number } }) {
      const bytes = objects.get(key)
      if (!bytes) return null
      const { offset, length } = options.range
      return { body: new Response(bytes.slice(offset, offset + length)).body }
    },
    async head(key: string) {
      return objects.has(key) ? {} : null
    },
    async list({ prefix, limit }: { prefix: string; limit: number }) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort()
      return {
        objects: keys.slice(0, Math.min(limit, pageSize)).map((key) => ({ key })),
        truncated: keys.length > Math.min(limit, pageSize),
      }
    },
    async delete(keys: string[]) {
      for (const key of keys) objects.delete(key)
    },
  }
  return { bucket: bucket as unknown as R2Bucket, objects }
}

// Node has no FixedLengthStream; this one passes bytes through and checks the length.
class TestFixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(length: number) {
    let seen = 0
    super({
      transform(chunk, controller) {
        seen += chunk.length
        controller.enqueue(chunk)
      },
      flush() {
        if (seen !== length) throw new Error(`expected ${length} bytes, got ${seen}`)
      },
    })
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('stream buffer', () => {
  it('stores pieces per download, reads slices of them, and deletes every page of a download', async () => {
    vi.stubGlobal('FixedLengthStream', TestFixedLengthStream)
    const { bucket, objects } = memoryBucket(2)
    const buffer = createStreamBuffer(bucket)
    for (const piece of [0, 1, 2]) {
      await buffer.putPiece('d-1', piece, new Response(Uint8Array.of(piece, piece + 10, piece + 20)).body!, 3)
    }
    await buffer.putPiece('d-2', 0, new Response(Uint8Array.of(9)).body!, 1)
    expect([...objects.keys()]).toContain('downloads/d-1/pieces/2')

    const slice = await buffer.readPiece('d-1', 1, { offset: 1, length: 2 })
    expect(new Uint8Array(await new Response(slice).arrayBuffer())).toEqual(Uint8Array.of(11, 21))
    expect(await buffer.readPiece('d-1', 7, { offset: 0, length: 1 })).toBeNull()
    expect(await buffer.hasPiece('d-1', 0)).toBe(true)
    expect(await buffer.hasPiece('d-1', 7)).toBe(false)

    await buffer.deleteDownload('d-1')
    expect([...objects.keys()]).toEqual(['downloads/d-2/pieces/0'])
    await buffer.deleteDownload('d-3')
  })
})
