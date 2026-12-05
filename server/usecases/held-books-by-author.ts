// The books the drive holds by an author (their page's first shelf). Kept apart from the author
// page itself, which requests read too, since the drive's books are read through book-files.

import { buildMediaKey, parseMediaKey } from '@shared/media-key'
import type { LibraryBook } from '@shared/types'
import { type AuthorId, authorIdOf, doubanBase } from './book-authors'
import { listLibraryBooks } from './book-files'
import { normalizeName } from './books'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { addonSources } from './metadata-addon-state'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { claimMetadataRead } from './metadata-read-lease'
import type { BookIdentityRecord, OpenLibraryAuthor } from './ports'

/** How many of an Open Library author's works are read to tell which held books are theirs. */
const HELD_WORKS_LIMIT = 500
/** How many held books that carry the author's name are checked against the author's ids. */
const HELD_CANDIDATES = 30

/**
 * The books the drive holds by this author. A held book carrying one of the author's names counts only
 * once their ids agree: an Open Library work must be among the author's works, and a Douban book must
 * credit the author's Douban id, so two authors who share a name are never mixed.
 */
export async function listHeldBooksByAuthor(deps: Deps, userId: string, id: string): Promise<LibraryBook[]> {
  const author = authorIdOf(id)
  const [library, identity] = await Promise.all([listLibraryBooks(deps, userId), authorIdentity(deps, author)])
  const names = identity.names.map(normalizeName).filter((name) => name.length > 1)
  const named = (value: string) => {
    const name = normalizeName(value)
    return name.length > 1 && names.some((known) => known === name || known.startsWith(name))
  }
  const candidates = library.filter((book) => book.authors.some(named)).slice(0, HELD_CANDIDATES)
  if (candidates.length === 0) return []
  const workKeys = await identity.workKeys()
  const otherKeys = candidates.flatMap(({ mediaKey }) => {
    const provider = parseMediaKey(mediaKey)?.provider
    return provider === 'isbn' || provider === 'doubanbook' ? [mediaKey] : []
  })
  const repo = deps.bookIdentitiesRepo
  const kept = new Map(((await repo?.list(otherKeys)) ?? []).map((record) => [record.mediaKey, record]))
  const douban = identity.doubanIds.size > 0 && otherKeys.length > 0 ? await doubanBase(deps) : null
  const needsDouban = (match: BookIdentityRecord) =>
    Boolean(douban && deps.bookAddons && match.doubanAuthorIds === null && !workKeys.has(match.workKey ?? ''))
  const isDue = (record: BookIdentityRecord | undefined, now: number) =>
    !record || (record.retryAt > 0 ? record.retryAt <= now : needsDouban(record))
  const due = otherKeys.filter((key) => isDue(kept.get(key), Date.now()))
  if (due.length && (await metadataCooldownUntil(deps, Date.now())) === null) {
    await keepBookIdentities(deps, due.slice(0, 8), kept, douban, needsDouban, isDue)
    if (due.length > 8) {
      deps.defer?.(() => keepBookIdentities(deps, due.slice(8, 16), new Map(), douban, needsDouban, isDue))
    }
  }
  return candidates.filter(({ mediaKey }) => {
    if (workKeys.has(mediaKey)) return true
    const match = kept.get(mediaKey)
    return Boolean(
      (match?.workKey && workKeys.has(match.workKey)) ||
        match?.doubanAuthorIds?.some((id) => identity.doubanIds.has(id)),
    )
  })
}

async function keepBookIdentities(
  deps: Deps,
  keys: string[],
  kept: Map<string, BookIdentityRecord>,
  douban: string | null,
  needsDouban: (record: BookIdentityRecord) => boolean,
  isDue: (record: BookIdentityRecord | undefined, now: number) => boolean,
) {
  const repo = deps.bookIdentitiesRepo
  if ((await metadataCooldownUntil(deps, Date.now())) !== null) return
  const release = await claimMetadataRead(deps.dispatchLanesRepo, 'book-identities')
  if (!release) return
  try {
    for (const record of (await repo?.list(keys)) ?? []) kept.set(record.mediaKey, record)
    for (const mediaKey of keys) {
      const now = Date.now()
      if ((await metadataCooldownUntil(deps, now)) !== null) break
      const previous = kept.get(mediaKey)
      if (!isDue(previous, now)) continue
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
        if (douban && deps.bookAddons && needsDouban(record)) {
          const book = isbn
            ? await deps.bookAddons.doubanByIsbn(douban, key.id)
            : await deps.bookAddons.doubanBook(douban, key.id)
          record.doubanAuthorIds = book?.authorRefs.flatMap(({ id }) => (id ? [id] : [])) ?? []
        }
      } catch (error) {
        await noteMetadataBusy(deps, error, now)
        record.retryAt = now + 3_600_000
      }
      kept.set(mediaKey, record)
      await repo?.save(record)
    }
  } finally {
    await release()
  }
}

/** The names an author goes by, the Douban ids that credit them, and (read on demand) their Open Library works. */
async function authorIdentity(
  deps: Deps,
  author: AuthorId,
): Promise<{ names: string[]; doubanIds: Set<string>; workKeys: () => Promise<Set<string>> }> {
  if (author.source === 'douban') {
    const douban = await doubanBase(deps)
    const works = douban && deps.bookAddons ? await deps.bookAddons.doubanAuthorWorks(douban, author.id, 1) : null
    return {
      names: works ? [works.name, ...works.name.split(/\s+/)] : [],
      doubanIds: new Set([`douban-${author.id}`]),
      workKeys: async () => new Set(),
    }
  }
  const source = await resolveSourceTarget(deps, 'openlibrary')
  const record: OpenLibraryAuthor = await deps.bookProvider.author(source, author.id)
  const wiki = record.wikidataId ? await addonSources(deps, 'wikipedia').catch(() => null) : null
  const person = wiki && record.wikidataId ? await deps.artistProfile.person(wiki, record.wikidataId) : null
  return {
    names: [record.name, ...record.alternateNames],
    doubanIds: new Set((person?.doubanIds ?? []).map((value) => `douban-${value}`)),
    workKeys: async () => {
      const works = await deps.bookProvider.authorWorks(source, author.id, 1, HELD_WORKS_LIMIT).catch(() => null)
      return new Set((works?.results ?? []).map((work) => work.mediaKey))
    },
  }
}
