import { throwIfMetadataBusy } from '@server/adapters/gateways/metadata-cloud'
import { type BookProvider, BookProviderError, type OpenLibraryAuthor } from '@server/usecases/ports'
import { buildMediaKey, parseMediaKey } from '@shared/media-key'
import type {
  BookAuthorRef,
  BookCover,
  BookDetails,
  BookDiscoveryInput,
  BookEditionSummary,
  BookSearchItem,
  ResourcePage,
} from '@shared/types'

interface OpenLibrarySearchResponse {
  docs?: OpenLibrarySearchDoc[]
  numFound?: number
  start?: number
}

interface OpenLibraryTrendingResponse {
  works?: OpenLibrarySearchDoc[]
}

interface OpenLibrarySubjectResponse {
  works?: OpenLibrarySubjectWork[]
  work_count?: number
}

/** A subject listing's work: unlike search and trending, it names the cover `cover_id` and lists `authors` as objects. */
interface OpenLibrarySubjectWork {
  key?: string
  title?: string
  authors?: Array<{ name?: string; key?: string }>
  first_publish_year?: number
  cover_id?: number | null
}

interface OpenLibrarySearchDoc {
  key?: string
  title?: string
  author_name?: string[]
  author_key?: string[]
  language?: string[]
  first_publish_year?: number
  cover_i?: number
  isbn?: string[]
  edition_key?: string[]
  alternative_title?: string[]
}

interface OpenLibraryWorkResponse {
  key?: string
  title?: string
  subtitle?: string
  other_titles?: string[]
  description?: string | { value?: string }
  authors?: Array<{ author?: { key?: string } }>
  covers?: number[]
  first_publish_date?: string
  subjects?: string[]
}

interface OpenLibraryEditionResponse {
  key?: string
  title?: string
  subtitle?: string
  other_titles?: string[]
  authors?: Array<{ key?: string }>
  works?: Array<{ key?: string }>
  isbn_10?: string[]
  isbn_13?: string[]
  languages?: Array<{ key?: string }>
  covers?: number[]
  publish_date?: string
}

interface OpenLibraryEditionsResponse {
  entries?: OpenLibraryEditionResponse[]
  size?: number
}

interface OpenLibraryAuthorResponse {
  key?: string
  name?: string
  personal_name?: string
  alternate_names?: string[]
  birth_date?: string
  death_date?: string
  bio?: string | { value?: string }
  photos?: number[]
  remote_ids?: { wikidata?: string }
}

type BookMediaKey =
  | { provider: 'isbn'; resourceType: 'book'; id: string }
  | { provider: 'openlibrary'; resourceType: 'work' | 'edition'; id: string }

const OPEN_LIBRARY_DIRECT_BASE = 'https://openlibrary.org'
const OPEN_LIBRARY_COVER_BASE = 'https://covers.openlibrary.org/b'
const OPEN_LIBRARY_AUTHOR_PHOTO_BASE = 'https://covers.openlibrary.org/a'
const SEARCH_FIELDS = [
  'key',
  'title',
  'author_name',
  'author_key',
  'language',
  'first_publish_year',
  'cover_i',
  'isbn',
  'edition_key',
  'alternative_title',
].join(',')

export async function searchBooks(
  query: string,
  page = 1,
  pageSize = 20,
  base = OPEN_LIBRARY_DIRECT_BASE,
  metadataOrigin?: string,
  signal?: AbortSignal,
): Promise<ResourcePage<BookSearchItem>> {
  return searchWorks(base, { q: query }, page, pageSize, metadataOrigin, signal)
}

/** Search works by keyword (`q`), by author name (`author`) or by author id (`authorKey`); an author's most-edited first. */
async function searchWorks(
  base: string,
  filter: { q: string } | { author: string } | { authorKey: string; order?: 'editions' | 'newest' },
  page: number,
  pageSize: number,
  metadataOrigin?: string,
  signal?: AbortSignal,
): Promise<ResourcePage<BookSearchItem>> {
  const url = new URL(`${base}/search.json`)
  if ('q' in filter) url.searchParams.set('q', filter.q)
  else {
    if ('author' in filter) url.searchParams.set('author', filter.author)
    else url.searchParams.set('q', `author_key:${filter.authorKey}`)
    // `new` puts the latest first publish date first.
    url.searchParams.set('sort', 'order' in filter && filter.order === 'newest' ? 'new' : 'editions')
  }
  url.searchParams.set('fields', SEARCH_FIELDS)
  url.searchParams.set('limit', String(pageSize))
  url.searchParams.set('page', String(page))

  const payload = await fetchOpenLibraryJson<OpenLibrarySearchResponse>(url, {
    notFoundStatus: 502,
    metadataOrigin,
    signal,
  })
  if (payload.docs !== undefined && !Array.isArray(payload.docs)) {
    throw new BookProviderError('Open Library search response has invalid docs.', 502)
  }
  if (!Number.isInteger(payload.numFound) || (payload.numFound as number) < 0) {
    throw new BookProviderError('Open Library search response is missing an exact result count.', 502)
  }
  const results = (payload.docs ?? []).map(toBookSearchItem).filter((item): item is BookSearchItem => item !== null)
  return toResourcePage(results, page, pageSize, payload.numFound)
}

export async function discoverBooks(
  input: BookDiscoveryInput,
  base = OPEN_LIBRARY_DIRECT_BASE,
  metadataOrigin?: string,
): Promise<ResourcePage<BookSearchItem>> {
  if (input.mode === 'author' && input.author) {
    return searchWorks(base, { author: input.author }, input.page, input.pageSize, metadataOrigin)
  }
  if (input.mode === 'subject' && input.subject) {
    const url = new URL(`${base}/subjects/${encodeURIComponent(input.subject)}.json`)
    url.searchParams.set('limit', String(input.pageSize))
    url.searchParams.set('offset', String((input.page - 1) * input.pageSize))

    const payload = await fetchOpenLibraryJson<OpenLibrarySubjectResponse>(url, { notFoundStatus: 502, metadataOrigin })
    if (payload.works !== undefined && !Array.isArray(payload.works)) {
      throw new BookProviderError('Open Library subject response has invalid works.', 502)
    }
    if (!Number.isInteger(payload.work_count) || (payload.work_count as number) < 0) {
      throw new BookProviderError('Open Library subject response is missing an exact result count.', 502)
    }
    const results = (payload.works ?? [])
      .map(subjectWorkToSearchDoc)
      .map(toBookSearchItem)
      .filter((item): item is BookSearchItem => item !== null)
    return toResourcePage(results, input.page, input.pageSize, payload.work_count)
  }

  const url = new URL(`${base}/trending/${input.period}.json`)
  url.searchParams.set('limit', String(input.pageSize))
  url.searchParams.set('page', String(input.page))

  const payload = await fetchOpenLibraryJson<OpenLibraryTrendingResponse>(url, { notFoundStatus: 502, metadataOrigin })
  if (payload.works !== undefined && !Array.isArray(payload.works)) {
    throw new BookProviderError('Open Library trending response has invalid works.', 502)
  }
  const results = (payload.works ?? []).map(toBookSearchItem).filter((item): item is BookSearchItem => item !== null)
  return toResourcePage(results, input.page, input.pageSize)
}

export async function getBookDetails(
  mediaKey: string,
  base = OPEN_LIBRARY_DIRECT_BASE,
  metadataOrigin?: string,
): Promise<BookDetails> {
  const key = parseBookMediaKey(mediaKey)
  if (!key) throw new BookProviderError(`Unsupported book media key: ${mediaKey}`, 400)

  if (key.provider === 'isbn') {
    const edition = await fetchOpenLibraryJson<OpenLibraryEditionResponse>(`${base}/isbn/${key.id}.json`, {
      metadataOrigin,
    })
    return toBookDetailsFromEdition(base, key.id, edition, metadataOrigin)
  }

  if (key.resourceType === 'edition') {
    const edition = await fetchOpenLibraryJson<OpenLibraryEditionResponse>(`${base}/books/${key.id}.json`, {
      metadataOrigin,
    })
    return toBookDetailsFromEdition(base, null, edition, metadataOrigin)
  }

  const work = await fetchOpenLibraryJson<OpenLibraryWorkResponse>(`${base}/works/${key.id}.json`, { metadataOrigin })
  return toBookDetailsFromWork(base, work, metadataOrigin)
}

function parseBookMediaKey(mediaKey: string): BookMediaKey | null {
  const parts = parseMediaKey(mediaKey)
  if (parts?.provider === 'isbn' && parts.resourceType === 'book') {
    const isbn = normalizeIsbn(parts.id)
    return isbn ? { provider: 'isbn', resourceType: 'book', id: isbn } : null
  }
  if (parts?.provider === 'openlibrary' && (parts.resourceType === 'work' || parts.resourceType === 'edition')) {
    const id = parseOpenLibraryId(parts.id, parts.resourceType)
    return id ? { provider: 'openlibrary', resourceType: parts.resourceType, id } : null
  }
  return null
}

async function toBookDetailsFromEdition(
  base: string,
  requestedIsbn: string | null,
  edition: OpenLibraryEditionResponse,
  metadataOrigin?: string,
): Promise<BookDetails> {
  const editionId = parseOpenLibraryId(edition.key, 'edition')
  if (!editionId || !edition.title)
    throw new BookProviderError('Open Library edition response is missing required fields.', 502)

  const workId = parseOpenLibraryId(edition.works?.[0]?.key, 'work')
  const [work, authors] = await Promise.all([
    workId
      ? fetchOpenLibraryJson<OpenLibraryWorkResponse>(`${base}/works/${workId}.json`, {
          notFoundStatus: 502,
          metadataOrigin,
        })
      : null,
    listAuthors(base, edition.authors?.map((author) => author.key) ?? [], metadataOrigin),
  ])
  const editions = workId ? await listWorkEditions(base, workId, metadataOrigin) : [edition]
  const isbnCandidates = uniqueStrings([
    ...(requestedIsbn ? [requestedIsbn] : []),
    ...getEditionIsbns(edition),
    ...editions.flatMap(getEditionIsbns),
  ])
  const aliases = getTitleAliases(edition.title, [
    work?.title,
    work?.subtitle,
    ...(work?.other_titles ?? []),
    edition.subtitle,
    ...(edition.other_titles ?? []),
    ...editions.map((item) => item.title),
    ...editions.flatMap((item) => item.other_titles ?? []),
  ])
  const firstPublishYear = firstYear([work?.first_publish_date, edition.publish_date])

  return {
    mediaKey: requestedIsbn
      ? buildMediaKey({ provider: 'isbn', resourceType: 'book', id: requestedIsbn })
      : buildMediaKey({ provider: 'openlibrary', resourceType: 'edition', id: editionId }),
    title: edition.title,
    authors: authors.map((author) => author.name),
    authorRefs: authors,
    languages: uniqueStrings([...getEditionLanguages(edition), ...editions.flatMap(getEditionLanguages)]),
    firstPublishYear,
    coverUrl: getPrimaryCoverUrl(firstCoverIds(edition, work)),
    isbnCandidates,
    editionKeys: uniqueStrings([editionId, ...editions.map((item) => parseOpenLibraryId(item.key, 'edition') ?? '')]),
    aliases,
    description: getDescription(work?.description),
    subjects: workSubjects(work),
    covers: toBookCovers(firstCoverIds(edition, work) ?? []),
    workKey: workId ? buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id: workId }) : null,
    editionKey: buildMediaKey({ provider: 'openlibrary', resourceType: 'edition', id: editionId }),
    editions: toEditionSummaries(editions),
  }
}

async function toBookDetailsFromWork(
  base: string,
  work: OpenLibraryWorkResponse,
  metadataOrigin?: string,
): Promise<BookDetails> {
  const workId = parseOpenLibraryId(work.key, 'work')
  if (!workId || !work.title) throw new BookProviderError('Open Library work response is missing required fields.', 502)

  const [authors, editions] = await Promise.all([
    listAuthors(base, work.authors?.map((author) => author.author?.key) ?? [], metadataOrigin),
    listWorkEditions(base, workId, metadataOrigin),
  ])
  const isbnCandidates = uniqueStrings(editions.flatMap(getEditionIsbns))
  const editionKeys = uniqueStrings(editions.map((edition) => parseOpenLibraryId(edition.key, 'edition') ?? ''))

  return {
    mediaKey: buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id: workId }),
    title: work.title,
    authors: authors.map((author) => author.name),
    authorRefs: authors,
    languages: uniqueStrings(editions.flatMap(getEditionLanguages)),
    firstPublishYear: firstYear([work.first_publish_date, ...editions.map((edition) => edition.publish_date)]),
    coverUrl: getPrimaryCoverUrl(firstCoverIds(work, ...editions)),
    isbnCandidates,
    editionKeys,
    aliases: getTitleAliases(work.title, [
      work.subtitle,
      ...(work.other_titles ?? []),
      ...editions.map((edition) => edition.title),
      ...editions.flatMap((edition) => edition.other_titles ?? []),
    ]),
    description: getDescription(work.description),
    subjects: workSubjects(work),
    covers: toBookCovers(firstCoverIds(work, ...editions) ?? []),
    workKey: buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id: workId }),
    editionKey: editionKeys[0]
      ? buildMediaKey({ provider: 'openlibrary', resourceType: 'edition', id: editionKeys[0] })
      : null,
    editions: toEditionSummaries(editions),
  }
}

/** The work's first few subjects: Open Library lists many, most of them catalogue noise. */
function workSubjects(work: OpenLibraryWorkResponse | null): string[] {
  return uniqueStrings((work?.subjects ?? []).filter((subject) => !subject.includes(':'))).slice(0, 5)
}

function toBookSearchItem(doc: OpenLibrarySearchDoc): BookSearchItem | null {
  if (!doc.key || !doc.title) return null
  const workId = parseOpenLibraryId(doc.key, 'work')
  if (!workId) return null

  const isbnCandidates = uniqueStrings(
    (doc.isbn ?? []).map(normalizeIsbn).filter((isbn): isbn is string => Boolean(isbn)),
  )
  const mediaKey = buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id: workId })

  return {
    mediaKey,
    title: doc.title,
    authors: uniqueStrings(doc.author_name ?? []),
    authorRefs: searchAuthorRefs(doc),
    languages: uniqueStrings(doc.language ?? []),
    firstPublishYear: typeof doc.first_publish_year === 'number' ? doc.first_publish_year : null,
    coverUrl: typeof doc.cover_i === 'number' ? coverUrl('id', String(doc.cover_i), 'M') : null,
    isbnCandidates,
    editionKeys: uniqueStrings((doc.edition_key ?? []).map((key) => parseOpenLibraryId(key, 'edition') ?? '')),
    aliases: uniqueStrings(doc.alternative_title ?? [])
      .filter((title) => title !== doc.title)
      .slice(0, 8),
  }
}

function subjectWorkToSearchDoc(work: OpenLibrarySubjectWork): OpenLibrarySearchDoc {
  const authors = (work.authors ?? []).filter((author): author is { name: string; key?: string } =>
    Boolean(author.name),
  )
  return {
    key: work.key,
    title: work.title,
    author_name: authors.map((author) => author.name),
    // Each author's `/authors/OL…A`, in the same order, so the rail's posters link to them.
    author_key: authors.map((author) => author.key ?? ''),
    first_publish_year: work.first_publish_year,
    cover_i: typeof work.cover_id === 'number' ? work.cover_id : undefined,
  }
}

function toResourcePage<T>(results: T[], page: number, pageSize: number, totalResults?: number): ResourcePage<T> {
  const count =
    totalResults ?? (results.length === pageSize ? page * pageSize + 1 : (page - 1) * pageSize + results.length)
  return {
    results,
    page,
    totalPages: totalResults === undefined ? Math.max(page, Math.ceil(count / pageSize)) : Math.ceil(count / pageSize),
    totalResults: count,
  }
}

async function listWorkEditions(
  base: string,
  workId: string,
  metadataOrigin?: string,
): Promise<OpenLibraryEditionResponse[]> {
  const url = new URL(`${base}/works/${workId}/editions.json`)
  url.searchParams.set('limit', '20')
  const payload = await fetchOpenLibraryJson<OpenLibraryEditionsResponse>(url, { notFoundStatus: 502, metadataOrigin })
  if (payload.entries !== undefined && !Array.isArray(payload.entries)) {
    throw new BookProviderError('Open Library editions response has invalid entries.', 502)
  }
  return payload.entries ?? []
}

/** A work's authors, each with their Open Library id; two records with one name stay two authors. */
async function listAuthors(
  base: string,
  keys: Array<string | undefined>,
  metadataOrigin?: string,
): Promise<BookAuthorRef[]> {
  const authorIds = uniqueStrings(keys.map((key) => parseOpenLibraryId(key, 'author') ?? ''))
  const authors = await Promise.all(
    authorIds.map((id) =>
      fetchOpenLibraryJson<OpenLibraryAuthorResponse>(`${base}/authors/${id}.json`, {
        notFoundStatus: 502,
        metadataOrigin,
      }),
    ),
  )
  return authors.flatMap((author, index) => {
    const name = author.name?.trim()
    return name ? [{ name, id: authorIds[index] }] : []
  })
}

/** A search hit's authors: Open Library gives their names and ids in the same order. */
function searchAuthorRefs(doc: OpenLibrarySearchDoc): BookAuthorRef[] {
  const names = doc.author_name ?? []
  const keys = doc.author_key ?? []
  const aligned = names.length === keys.length
  const seen = new Set<string>()
  return names.flatMap((raw, index) => {
    const name = raw.trim()
    if (!name || seen.has(name)) return []
    seen.add(name)
    return [{ name, id: aligned ? parseOpenLibraryId(keys[index], 'author') : null }]
  })
}

/** An Open Library author: who they are, their photo, and the Wikidata item that links them elsewhere. */
async function getAuthor(base: string, id: string, metadataOrigin?: string): Promise<OpenLibraryAuthor> {
  const author = await fetchOpenLibraryJson<OpenLibraryAuthorResponse>(`${base}/authors/${id}.json`, { metadataOrigin })
  const name = author.name?.trim() || author.personal_name?.trim()
  if (!name) throw new BookProviderError('Open Library author response is missing a name.', 502)
  const photo = author.photos?.find((value) => Number.isInteger(value) && value > 0)
  const wikidata = author.remote_ids?.wikidata?.trim()
  return {
    id,
    name,
    alternateNames: uniqueStrings([author.personal_name, ...(author.alternate_names ?? [])])
      .filter((value) => value !== name && !value.includes(';'))
      .slice(0, 8),
    birthYear: firstYear([author.birth_date]),
    deathYear: firstYear([author.death_date]),
    bio: getDescription(author.bio),
    photoUrl: photo ? `${OPEN_LIBRARY_AUTHOR_PHOTO_BASE}/id/${photo}-L.jpg` : null,
    wikidataId: wikidata && /^Q\d+$/.test(wikidata) ? wikidata : null,
  }
}

async function fetchOpenLibraryJson<T>(
  input: URL | string,
  options: { notFoundStatus?: 404 | 502; metadataOrigin?: string; signal?: AbortSignal } = {},
): Promise<T> {
  let response: Response
  try {
    response = await fetch(input, { headers: { Accept: 'application/json' }, signal: options.signal })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Network request failed.'
    throw new BookProviderError(`Open Library request failed: ${message}`, 502)
  }
  await throwIfMetadataBusy(response, input, options.metadataOrigin)

  if (response.status === 404) {
    const status = options.notFoundStatus ?? 404
    const message = status === 404 ? 'Book not found in Open Library.' : 'Open Library request failed: 404'
    throw new BookProviderError(message, status)
  }
  if (!response.ok) throw new BookProviderError(`Open Library request failed: ${response.status}`, 502)

  try {
    return (await response.json()) as T
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid JSON response.'
    throw new BookProviderError(`Open Library returned invalid JSON: ${message}`, 502)
  }
}

function toEditionSummaries(editions: OpenLibraryEditionResponse[]): BookEditionSummary[] {
  return editions
    .map((edition) => {
      const id = parseOpenLibraryId(edition.key, 'edition')
      if (!id) return null
      return {
        mediaKey: buildMediaKey({ provider: 'openlibrary', resourceType: 'edition', id }),
        openLibraryId: id,
        title: edition.title?.trim() || null,
        publishYear: firstYear([edition.publish_date]),
        languages: getEditionLanguages(edition),
        isbnCandidates: getEditionIsbns(edition),
      }
    })
    .filter((edition): edition is BookEditionSummary => edition !== null)
}

function getEditionIsbns(edition: OpenLibraryEditionResponse): string[] {
  return uniqueStrings([...(edition.isbn_13 ?? []), ...(edition.isbn_10 ?? [])].map(normalizeIsbn).filter(Boolean))
}

function getEditionLanguages(edition: OpenLibraryEditionResponse): string[] {
  return uniqueStrings(
    (edition.languages ?? [])
      .map((language) => language.key?.split('/').pop()?.trim())
      .filter((language): language is string => Boolean(language)),
  )
}

function toBookCovers(ids: number[]): BookCover[] {
  const id = ids.find((value) => Number.isInteger(value) && value > 0)
  if (!id) return []
  return [
    { source: 'openlibrary', size: 'small', url: coverUrl('id', String(id), 'S') },
    { source: 'openlibrary', size: 'medium', url: coverUrl('id', String(id), 'M') },
    { source: 'openlibrary', size: 'large', url: coverUrl('id', String(id), 'L') },
  ]
}

function firstCoverIds(...items: Array<{ covers?: number[] } | null | undefined>): number[] | null {
  return items.find((item) => item?.covers?.length)?.covers ?? null
}

function getPrimaryCoverUrl(ids: number[] | null): string | null {
  const id = ids?.find((value) => Number.isInteger(value) && value > 0)
  return id ? coverUrl('id', String(id), 'M') : null
}

function coverUrl(kind: 'id' | 'isbn' | 'olid', id: string, size: 'S' | 'M' | 'L'): string {
  return `${OPEN_LIBRARY_COVER_BASE}/${kind}/${encodeURIComponent(id)}-${size}.jpg`
}

function getTitleAliases(title: string, values: Array<string | null | undefined>): string[] {
  return uniqueStrings(values)
    .filter((value) => value !== title)
    .slice(0, 8)
}

function getDescription(value: string | { value?: string } | undefined): string | null {
  if (typeof value === 'string') return value.trim() || null
  return value?.value?.trim() || null
}

function firstYear(values: Array<string | undefined>): number | null {
  const years = values
    .map((value) => value?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/)?.[1])
    .filter((year): year is string => Boolean(year))
    .map(Number)
  return years.length > 0 ? Math.min(...years) : null
}

function normalizeIsbn(value: string | undefined): string | null {
  const isbn = value?.replace(/[\s-]+/g, '').toUpperCase()
  if (!isbn) return null
  if (/^\d{9}[\dX]$/.test(isbn) || /^\d{13}$/.test(isbn)) return isbn
  return null
}

function parseOpenLibraryId(value: string | undefined, kind: 'work' | 'edition' | 'author'): string | null {
  const id = value?.split('/').pop()?.trim()
  if (!id) return null
  if (kind === 'work' && /^OL\d+W$/.test(id)) return id
  if (kind === 'edition' && /^OL\d+M$/.test(id)) return id
  if (kind === 'author' && /^OL\d+A$/.test(id)) return id
  return null
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))]
}

export function createOpenLibraryBookProvider(metadataOrigin?: string): BookProvider {
  return {
    search: (source, query, page, pageSize) =>
      searchBooks(query, page, pageSize, source.baseUrl, metadataOrigin, source.signal),
    discover: (source, input) => discoverBooks(input, source.baseUrl, metadataOrigin),
    details: (source, mediaKey) => getBookDetails(mediaKey, source.baseUrl, metadataOrigin),
    author: (source, id) => getAuthor(source.baseUrl, id, metadataOrigin),
    authorWorks: (source, id, page, pageSize, order) =>
      searchWorks(source.baseUrl, { authorKey: id, order }, page, pageSize, metadataOrigin),
    async probe(source) {
      await searchBooks('the', 1, 1, source.baseUrl, metadataOrigin)
    },
    async editions(source, mediaKey, page, pageSize) {
      const base = source.baseUrl
      const key = parseBookMediaKey(mediaKey)
      if (key?.provider !== 'openlibrary' || key.resourceType !== 'work') {
        throw new BookProviderError('A book work identifier is required.', 400)
      }
      const url = new URL(`${base}/works/${key.id}/editions.json`)
      url.searchParams.set('offset', String((page - 1) * pageSize))
      url.searchParams.set('limit', String(pageSize))
      const payload = await fetchOpenLibraryJson<OpenLibraryEditionsResponse>(url, { metadataOrigin })
      if (!Array.isArray(payload.entries) || !Number.isInteger(payload.size) || (payload.size as number) < 0) {
        throw new BookProviderError('Open Library editions response is missing pagination metadata.', 502)
      }
      return toResourcePage(toEditionSummaries(payload.entries), page, pageSize, payload.size)
    },
  }
}

export const openLibraryBookProvider = createOpenLibraryBookProvider()
