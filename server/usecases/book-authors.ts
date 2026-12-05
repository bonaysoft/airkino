import { parseBookAuthorId } from '@shared/book-address'
import type { BookAuthorBiography, BookAuthorDetails, BookSearchItem, ResourcePage } from '@shared/types'
import { bookAddonBases, doubanCoverPath, doubanSearchItem, normalizeName } from './books'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { addonSources } from './metadata-addon-state'
import { BookProviderError, type DoubanPersonage } from './ports'

export type AuthorId = NonNullable<ReturnType<typeof parseBookAuthorId>>

export function authorIdOf(id: string): AuthorId {
  const parsed = parseBookAuthorId(id)
  if (!parsed) throw new BookProviderError(`Unsupported author id: ${id}`, 400)
  return parsed
}

/** Douban is read for an author only while Douban Book is on. */
export async function doubanBase(deps: Deps): Promise<string | null> {
  return deps.bookAddons ? (await bookAddonBases(deps)).douban : null
}

/**
 * An author page: an Open Library author with their photo, life years and a biography from English
 * Wikipedia (through their Wikidata item), Open Library or their Douban person page. A Chinese
 * reader reads the Douban biography first, since it is written in Chinese.
 *
 * A Douban author (`douban-<id>`) AirMeta maps to an Open Library author is that author (the page
 * moves to their id); one it does not map is read from Douban alone.
 */
export async function getBookAuthor(deps: Deps, id: string, language?: string): Promise<BookAuthorDetails> {
  const author = authorIdOf(id)
  if (author.source === 'douban') {
    const douban = await doubanBase(deps)
    if (!douban || !deps.bookAddons) throw new BookProviderError('Douban Book is turned off.', 404)
    const matched = deps.bookIds
      ? await deps.bookIds.matchAuthor({ source: 'douban', id: author.id }).catch(() => undefined)
      : undefined
    if (matched) return getOpenLibraryAuthor(deps, matched, language)
    return getDoubanAuthor(deps, douban, author.id)
  }
  return getOpenLibraryAuthor(deps, author.id, language)
}

async function getOpenLibraryAuthor(deps: Deps, id: string, language?: string): Promise<BookAuthorDetails> {
  const source = await resolveSourceTarget(deps, 'openlibrary')
  const [author, wiki, douban] = await Promise.all([
    deps.bookProvider.author(source, id),
    addonSources(deps, 'wikipedia').catch(() => null),
    doubanBase(deps),
  ])
  const person =
    wiki && author.wikidataId
      ? await deps.artistProfile.person(wiki, author.wikidataId)
      : { biography: null, doubanIds: [] }
  const chinese = Boolean(language?.toLowerCase().startsWith('zh'))
  const wikipedia: BookAuthorBiography | null = person.biography
    ? { text: person.biography.summary, source: 'wikipedia', url: person.biography.url }
    : null
  const openLibrary: BookAuthorBiography | null = author.bio
    ? { text: author.bio, source: 'openlibrary', url: `https://openlibrary.org/authors/${id}` }
    : null
  // Douban is asked only for what the others lack, or for a Chinese reader's biography.
  const needsDouban = chinese || !author.photoUrl || (!wikipedia && !openLibrary)
  const personage =
    douban && needsDouban && person.doubanIds.length > 0 ? await findPersonage(deps, douban, person.doubanIds) : null
  const fromDouban = personage ? doubanBiography(personage) : null
  return {
    id: author.id,
    name: author.name,
    alternateNames: author.alternateNames,
    photoUrl: author.photoUrl ?? doubanCoverPath(personage?.photoUrl ?? null),
    birthYear: author.birthYear ?? personage?.birthYear ?? null,
    deathYear: author.deathYear,
    biography: chinese ? (fromDouban ?? wikipedia ?? openLibrary) : (wikipedia ?? openLibrary ?? fromDouban),
  }
}

/**
 * The Douban person behind the ids Wikidata keeps for an author: Wikidata holds both their person id
 * and their book-author id, whose books page names the person.
 */
async function findPersonage(deps: Deps, douban: string, ids: string[]): Promise<DoubanPersonage | null> {
  const addons = deps.bookAddons
  if (!addons) return null
  for (const id of ids.slice(0, 2)) {
    const found = await addons.doubanPersonage(douban, id)
    if (found) return found
    const works = await addons.doubanAuthorWorks(douban, id, 1).catch(() => null)
    if (works?.personageId) return addons.doubanPersonage(douban, works.personageId)
  }
  return null
}

function doubanBiography(personage: DoubanPersonage): BookAuthorBiography | null {
  return personage.bio
    ? { text: personage.bio, source: 'doubanbook', url: `https://www.douban.com/personage/${personage.id}/` }
    : null
}

async function getDoubanAuthor(deps: Deps, douban: string, id: string): Promise<BookAuthorDetails> {
  const addons = deps.bookAddons
  if (!addons) throw new BookProviderError('Douban Book is turned off.', 404)
  const works = await addons.doubanAuthorWorks(douban, id, 1)
  const personage = works.personageId ? await addons.doubanPersonage(douban, works.personageId) : null
  return {
    id: `douban-${id}`,
    name: personage?.name ?? works.name,
    alternateNames: personage?.latinName ? [personage.latinName] : [],
    photoUrl: doubanCoverPath(personage?.photoUrl ?? null),
    birthYear: personage?.birthYear ?? null,
    deathYear: null,
    biography: personage ? doubanBiography(personage) : null,
  }
}

/**
 * The works of an author by their id, never by name: Open Library's for an Open Library author,
 * Douban's (a page of Douban's own size) for a Douban author.
 */
export async function listBookAuthorWorks(
  deps: Deps,
  id: string,
  page: number,
  pageSize: number,
): Promise<ResourcePage<BookSearchItem> & { pageSize: number }> {
  const author = authorIdOf(id)
  if (author.source === 'openlibrary') {
    const source = await resolveSourceTarget(deps, 'openlibrary')
    return { ...(await deps.bookProvider.authorWorks(source, author.id, page, pageSize)), pageSize }
  }
  const douban = await doubanBase(deps)
  if (!douban || !deps.bookAddons) throw new BookProviderError('Douban Book is turned off.', 404)
  const works = await deps.bookAddons.doubanAuthorWorks(douban, author.id, page)
  const name = normalizeName(works.name)
  const results = works.items.map((hit) => {
    const item = doubanSearchItem(hit)
    // A book's first credited name is this author when the author's own page names them so.
    const first = hit.authors[0]
    return first && name.startsWith(normalizeName(first))
      ? { ...item, authorRefs: [{ name: first, id: `douban-${author.id}` }] }
      : item
  })
  return {
    results,
    page,
    totalPages: Math.max(1, Math.ceil(works.total / works.pageSize)),
    totalResults: works.total,
    pageSize: works.pageSize,
  }
}
