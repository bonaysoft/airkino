import type { StreamBuffer } from '@server/usecases/ports'

// R2 deletes at most 1000 keys per call and lists at most 1000 per page.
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
      // Each page is deleted before the next listing, so the listing restarts
      // from the prefix instead of following a cursor over deleted keys.
      for (;;) {
        const page = await bucket.list({ prefix: downloadPrefix(downloadId), limit: BATCH })
        if (page.objects.length === 0) return
        await bucket.delete(page.objects.map((object) => object.key))
        if (!page.truncated) return
      }
    },
  }
}
