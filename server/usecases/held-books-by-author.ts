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
  const douban = identity.doubanIds.size > 0 ? await doubanBase(deps) : null
  const creditsDouban = async (read: () => Promise<{ authorRefs: Array<{ id: string | null }> } | null>) =>
    Boolean((await read().catch(() => null))?.authorRefs.some((ref) => ref.id && identity.doubanIds.has(ref.id)))
  const confirmed = await Promise.all(
    candidates.map(async (book) => {
      const key = parseMediaKey(book.mediaKey)
      if (key?.provider === 'openlibrary') return workKeys.has(book.mediaKey)
      const addons = deps.bookAddons
      if (key?.provider === 'doubanbook') {
        return douban && addons ? creditsDouban(() => addons.doubanBook(douban, key.id)) : false
      }
      if (key?.provider === 'isbn') {
        const match = await deps.bookIds?.match({ source: 'isbn', id: key.id }).catch(() => undefined)
        const work = match?.openLibraryWork
          ? buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id: match.openLibraryWork })
          : null
        if (work && workKeys.has(work)) return true
        return douban && addons ? creditsDouban(() => addons.doubanByIsbn(douban, key.id)) : false
      }
      return false
    }),
  )
  return candidates.filter((_, index) => confirmed[index])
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
