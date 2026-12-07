import type { StreamBuffer } from '../ports'

const BATCH = 1000

function downloadPrefix(downloadId: string): string {
  return `downloads/${downloadId}/pieces/`
}

function pieceKey(downloadId: string, piece: number): string {
  return `${downloadPrefix(downloadId)}${piece}`
}

export function createStreamBuffer(bucket: R2Bucket): StreamBuffer {
  return {
    async putPiece(downloadId, piece, body, length) {
      const { readable, writable } = new FixedLengthStream(length)
      const piped = body.pipeTo(writable)
      await Promise.all([bucket.put(pieceKey(downloadId, piece), readable), piped])
    },

    async readPiece(downloadId, piece, slice) {
      const object = await bucket.get(pieceKey(downloadId, piece), {
        range: { offset: slice.offset, length: slice.length },
      })
      return object ? object.body : null
    },

    async hasPiece(downloadId, piece) {
      return (await bucket.head(pieceKey(downloadId, piece))) !== null
    },

    async deleteDownload(downloadId) {
      for (;;) {
        const page = await bucket.list({ prefix: downloadPrefix(downloadId), limit: BATCH })
        if (page.objects.length === 0) return
        await bucket.delete(page.objects.map((object) => object.key))
        if (!page.truncated) return
      }
    },
  }
}
