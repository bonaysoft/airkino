import { fetchMetadata, type MetadataDestination } from '@server/adapters/gateways/airmeta-transport'
import { throwIfMetadataBusy } from '@server/adapters/gateways/metadata-cloud'
import { type BookProvider, BookProviderError } from '@server/usecases/ports'
import { buildMediaKey, parseMediaKey } from '@shared/media-key'
import type { BookAuthorRef, BookCover, BookDetails, BookEditionSummary } from '@shared/types'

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

const OPEN_LIBRARY_DIRECT_BASE = 'https://openlibrary.org'
const OPEN_LIBRARY_COVER_BASE = 'https://covers.openlibrary.org/b'
export async function getBookDetails(
  mediaKey: string,
  base = OPEN_LIBRARY_DIRECT_BASE,
  metadataOrigin?: MetadataDestination,
): Promise<BookDetails> {
  const parts = parseMediaKey(mediaKey)
  const id =
    parts?.provider === 'openlibrary' && parts.resourceType === 'edition'
      ? parseOpenLibraryId(parts.id, 'edition')
      : null
  if (!id) throw new BookProviderError(`Unsupported book media key: ${mediaKey}`, 400)
  const edition = await fetchOpenLibraryJson<OpenLibraryEditionResponse>(`${base}/books/${id}.json`, { metadataOrigin })
  return toBookDetailsFromEdition(base, edition, metadataOrigin)
}

async function toBookDetailsFromEdition(
  base: string,
  edition: OpenLibraryEditionResponse,
  metadataOrigin?: MetadataDestination,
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
  const isbnCandidates = uniqueStrings([...getEditionIsbns(edition), ...editions.flatMap(getEditionIsbns)])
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
    mediaKey: buildMediaKey({ provider: 'openlibrary', resourceType: 'edition', id: editionId }),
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

/** The work's first few subjects: Open Library lists many, most of them catalogue noise. */
function workSubjects(work: OpenLibraryWorkResponse | null): string[] {
  return uniqueStrings((work?.subjects ?? []).filter((subject) => !subject.includes(':'))).slice(0, 5)
}

async function listWorkEditions(
  base: string,
  workId: string,
  metadataOrigin?: MetadataDestination,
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
  metadataOrigin?: MetadataDestination,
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

async function fetchOpenLibraryJson<T>(
  input: URL | string,
  options: { notFoundStatus?: 404 | 502; metadataOrigin?: MetadataDestination; signal?: AbortSignal } = {},
): Promise<T> {
  let response: Response
  try {
    response = await fetchMetadata(options.metadataOrigin, input, {
      headers: { Accept: 'application/json' },
      signal: options.signal,
    })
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

export function createOpenLibraryBookProvider(metadataOrigin?: MetadataDestination): BookProvider {
  return {
    details: (source, mediaKey) => getBookDetails(mediaKey, source.baseUrl, metadataOrigin),
    async editions(source, mediaKey, page, pageSize) {
      const base = source.baseUrl
      const key = parseMediaKey(mediaKey)
      if (key?.provider !== 'openlibrary' || key.resourceType !== 'work' || !parseOpenLibraryId(key.id, 'work')) {
        throw new BookProviderError('A book work identifier is required.', 400)
      }
      const url = new URL(`${base}/works/${key.id}/editions.json`)
      url.searchParams.set('offset', String((page - 1) * pageSize))
      url.searchParams.set('limit', String(pageSize))
      const payload = await fetchOpenLibraryJson<OpenLibraryEditionsResponse>(url, { metadataOrigin })
      if (!Array.isArray(payload.entries) || !Number.isInteger(payload.size) || (payload.size as number) < 0) {
        throw new BookProviderError('Open Library editions response is missing pagination metadata.', 502)
      }
      const totalResults = payload.size as number
      return {
        results: toEditionSummaries(payload.entries),
        page,
        totalResults,
        totalPages: Math.ceil(totalResults / pageSize),
      }
    },
    async probe(source) {
      const url = new URL(`${source.baseUrl}/search.json`)
      url.search = 'q=the&limit=1&fields=key'
      const result = await fetchOpenLibraryJson<{ docs?: unknown }>(url, { metadataOrigin, notFoundStatus: 502 })
      if (!Array.isArray(result.docs)) throw new BookProviderError('Invalid Open Library search response', 502)
    },
  }
}

export const openLibraryBookProvider = createOpenLibraryBookProvider()
