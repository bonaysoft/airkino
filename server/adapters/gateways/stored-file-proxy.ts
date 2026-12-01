import type { StoredFileProxy } from '@server/usecases/ports'

const RESPONSE_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']

/** Streams a stored file's bytes through the Worker, passing the player's Range on and the storage's answer back. */
export function createStoredFileProxy(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): StoredFileProxy {
  return {
    async fetch(request, input) {
      const headers = new Headers(request.headers)
      if (input.range) headers.set('Range', input.range)
      const upstream = await fetchImpl(request.url, { method: input.method, headers })
      const responseHeaders = new Headers()
      for (const name of RESPONSE_HEADERS) {
        const value = upstream.headers.get(name)
        if (value) responseHeaders.set(name, value)
      }
      return new Response(input.method === 'HEAD' ? null : upstream.body, {
        status: upstream.status,
        headers: responseHeaders,
      })
    },
  }
}

export const storedFileProxy: StoredFileProxy = createStoredFileProxy()
