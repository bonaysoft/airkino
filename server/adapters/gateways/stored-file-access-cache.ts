import type { SecretSealer } from '@server/modules/platform'
import type { StoredFileAccess, StoredFileAccessCache } from '@server/usecases/ports'

/** The made-up origin the Cache API keys entries under; it is never fetched. */
const CACHE_KEY_ORIGIN = 'https://stored-file-access.airkino.internal'
const MEMORY_LIMIT = 256

interface Entry {
  access: StoredFileAccess
  expiresAt: number
}

/** Shared by every request the isolate serves, so a player's next range request often never leaves it. */
const isolateMemory = new Map<string, Entry>()

/**
 * Keeps opened files in the isolate's memory and in the data center's Workers cache, sealed under
 * the instance secret because an entry is a signed link or a request with a storage's bearer token.
 * Cache failures are misses: they never stop a file from playing.
 */
export function createStoredFileAccessCache(input: {
  cache: Cache | undefined
  sealer: SecretSealer
  memory?: Map<string, Entry>
  now?: () => number
}): StoredFileAccessCache {
  const memory = input.memory ?? isolateMemory
  const now = input.now ?? Date.now

  function remember(key: string, entry: Entry) {
    memory.delete(key)
    memory.set(key, entry)
    while (memory.size > MEMORY_LIMIT) {
      const oldest = memory.keys().next().value
      if (oldest === undefined) break
      memory.delete(oldest)
    }
  }

  return {
    async get(key) {
      const held = memory.get(key)
      if (held && held.expiresAt > now()) return held.access
      if (held) memory.delete(key)
      if (!input.cache) return null
      try {
        const response = await input.cache.match(await cacheUrl(key))
        if (!response) return null
        const entry = toEntry(await input.sealer.open(await response.text()))
        if (!entry || entry.expiresAt <= now()) return null
        remember(key, entry)
        return entry.access
      } catch {
        return null
      }
    },

    async put(key, access, ttlSeconds) {
      const entry: Entry = { access, expiresAt: now() + ttlSeconds * 1000 }
      remember(key, entry)
      if (!input.cache) return
      try {
        await input.cache.put(
          await cacheUrl(key),
          new Response(await input.sealer.seal(entry), {
            // Not `private`: the Workers cache refuses to store a private response. The entry is
            // sealed and only this Worker reads its cache, so nothing is exposed by storing it.
            headers: { 'Content-Type': 'text/plain', 'Cache-Control': `max-age=${ttlSeconds}` },
          }),
        )
      } catch {
        // The isolate still remembers it.
      }
    },
  }
}

/** The key is hashed so storage paths never show up in cache keys. */
async function cacheUrl(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${CACHE_KEY_ORIGIN}/${hex}`
}

function toEntry(value: unknown): Entry | null {
  if (!isRecord(value) || typeof value.expiresAt !== 'number' || !isRecord(value.access)) return null
  const access = value.access
  if (access.kind === 'redirect' && typeof access.location === 'string') {
    return { access: { kind: 'redirect', location: access.location }, expiresAt: value.expiresAt }
  }
  if (access.kind === 'proxy' && isRecord(access.request) && typeof access.request.url === 'string') {
    const headers = isRecord(access.request.headers) ? access.request.headers : {}
    if (!Object.values(headers).every((header) => typeof header === 'string')) return null
    return {
      access: { kind: 'proxy', request: { url: access.request.url, headers: headers as Record<string, string> } },
      expiresAt: value.expiresAt,
    }
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
