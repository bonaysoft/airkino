import { buildMediaKey, parseMediaKey } from '@shared/media-key'
import { doubanBase } from './book-authors'
import type { Deps } from './deps'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { claimMetadataRead } from './metadata-read-lease'
import type { BookIdentityRecord } from './ports'

export function needsBookIdentity(mediaKey: string): boolean {
  const provider = parseMediaKey(mediaKey)?.provider
  return provider === 'isbn' || provider === 'doubanbook'
}

export async function keepBookIdentities(
  deps: Deps,
  keys: string[],
  kept: Map<string, BookIdentityRecord>,
  options: { unknownOnly?: boolean; skipDouban?: boolean; workKeys?: ReadonlySet<string> } = {},
) {
  const repo = deps.bookIdentitiesRepo
  if (!repo || !keys.length) return
  if ((await metadataCooldownUntil(deps, Date.now())) !== null) return
  const release = await claimMetadataRead(deps.dispatchLanesRepo, 'book-identities')
  if (!release) return
  try {
    for (const record of await repo.list(keys)) kept.set(record.mediaKey, record)
    const pending = keys.filter((key) => {
      const record = kept.get(key)
      if (!record) return true
      if (options.unknownOnly) return false
      return record.retryAt > 0 ? record.retryAt <= Date.now() : record.doubanAuthorIds === null
    })
    if (!pending.length) return
    const douban = options.skipDouban ? null : await doubanBase(deps)
    const addons = deps.bookAddons
    for (const mediaKey of pending) {
      const now = Date.now()
      if ((await metadataCooldownUntil(deps, now)) !== null) break
      const previous = kept.get(mediaKey)
      const key = parseMediaKey(mediaKey)
      if (!key) continue
      const isbn = key.provider === 'isbn'
      const record: BookIdentityRecord = {
        mediaKey,
        workKey: previous?.workKey ?? null,
        doubanAuthorIds: previous?.doubanAuthorIds ?? null,
        retryAt: 0,
        updatedAt: now,
      }
      try {
        if (isbn && !record.workKey && (!previous || previous.retryAt > 0)) {
          const match = await deps.bookIds?.match({ source: 'isbn', id: key.id })
          if (match?.openLibraryWork) {
            record.workKey = buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id: match.openLibraryWork })
          } else if (match === undefined && deps.bookIds) record.retryAt = now + 3_600_000
        }
        if (douban && addons && record.doubanAuthorIds === null && !options.workKeys?.has(record.workKey ?? '')) {
          const book = isbn ? await addons.doubanByIsbn(douban, key.id) : await addons.doubanBook(douban, key.id)
          record.doubanAuthorIds = book?.authorRefs.flatMap(({ id }) => (id ? [id] : [])) ?? []
        }
      } catch (error) {
        await noteMetadataBusy(deps, error, now)
        record.retryAt = now + 3_600_000
      }
      kept.set(mediaKey, record)
      await repo.save(record)
    }
  } finally {
    await release()
  }
}
