// The books the drive holds by an author (their page's first shelf). Kept apart from the author
// page itself, which requests read too, since the drive's books are read through book-files.

import type { LibraryBook } from '@shared/types'
import { type AuthorId, authorIdOf, doubanBase } from './book-authors'
import { listLibraryBooks } from './book-files'
import { keepBookIdentities, needsBookIdentity } from './book-identities'
import { normalizeName } from './books'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { addonSources } from './metadata-addon-state'
import type { OpenLibraryAuthor } from './ports'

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
  const keys = candidates.map(({ mediaKey }) => mediaKey).filter(needsBookIdentity)
  const kept = new Map(((await deps.bookIdentitiesRepo?.list(keys)) ?? []).map((record) => [record.mediaKey, record]))
  const unknown = keys.filter((key) => !kept.has(key))
  const foreground = unknown.slice(0, 8)
  await keepBookIdentities(deps, foreground, kept, {
    unknownOnly: true,
    workKeys,
    skipDouban: identity.doubanIds.size === 0,
  })
  const foregroundKeys = new Set(foreground)
  const background = keys
    .filter((key) => {
      if (foregroundKeys.has(key)) return false
      const record = kept.get(key)
      if (!record) return true
      if (record.retryAt > 0) return record.retryAt <= Date.now()
      return identity.doubanIds.size > 0 && record.doubanAuthorIds === null && !workKeys.has(record.workKey ?? '')
    })
    .slice(0, 4)
  if (background.length) deps.defer?.(() => keepBookIdentities(deps, background, new Map()))
  return candidates.filter(({ mediaKey }) => {
    if (workKeys.has(mediaKey)) return true
    const match = kept.get(mediaKey)
    return Boolean(
      (match?.workKey && workKeys.has(match.workKey)) ||
        match?.doubanAuthorIds?.some((id) => identity.doubanIds.has(id)),
    )
  })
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
