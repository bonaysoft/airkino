import { metadataBusyError } from '@server/adapters/gateways/metadata-cloud'
import {
  type BookAddonsProvider,
  BookProviderError,
  type DoubanAuthorWorks,
  type DoubanBookEdition,
  type DoubanBookHit,
  type GoogleBooksVolume,
  type MetadataReadOptions,
} from '@server/usecases/ports'

// Both add to a book page or a search; a slow answer is skipped rather than waited on.
const TIMEOUT_MS = 6000

interface DoubanPerson {
  id?: string | null
  name?: string
}

interface DoubanSubjectResponse {
  id?: string
  title?: string
  subtitle?: string | null
  originalTitle?: string | null
  authors?: DoubanPerson[]
  translators?: DoubanPerson[]
  publisher?: string | null
  publishDate?: string | null
  pages?: number | null
  isbn?: string | null
  series?: { name?: string } | null
  rating?: number | null
  votes?: number | null
  cover?: string | null
  summary?: string | null
}

interface DoubanListItem {
  id?: string
  title?: string
  cover?: string | null
  rating?: number | null
  votes?: number | null
  info?: string | null
}

interface DoubanListResponse {
  items?: DoubanListItem[]
}

interface DoubanAuthorWorksResponse {
  id?: string
  personageId?: string | null
  name?: string
  total?: number | null
  items?: DoubanListItem[]
}

interface DoubanPersonageResponse {
  id?: string
  name?: string
  latinName?: string | null
  photo?: string | null
  bio?: string | null
  facts?: unknown
}

/** How many books a page of a Douban author's books holds. */
const DOUBAN_AUTHOR_PAGE_SIZE = 10

interface GoogleVolumesResponse {
  items?: GoogleVolume[]
}

interface GoogleVolume {
  id?: string
  volumeInfo?: {
    title?: string
    subtitle?: string
    authors?: string[]
    publisher?: string
    publishedDate?: string
    description?: string
    pageCount?: number
    averageRating?: number
    ratingsCount?: number
    language?: string
    industryIdentifiers?: Array<{ type?: string; identifier?: string }>
    imageLinks?: { thumbnail?: string; smallThumbnail?: string }
  }
}

async function readJson<T>(url: string, options?: MetadataReadOptions): Promise<{ status: number; body: T | null }> {
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS)
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    })
    if (!response.ok) {
      await response.body?.cancel()
      options?.signal?.throwIfAborted()
      const fromAirMeta = !response.url || new URL(response.url).origin === new URL(url).origin
      const busy = fromAirMeta ? metadataBusyError(response) : null
      if (busy) options?.onBusy?.(busy.retryAfterSeconds)
      return { status: response.status, body: null }
    }
    return { status: response.status, body: (await response.json()) as T }
  } catch {
    options?.signal?.throwIfAborted()
    return { status: 502, body: null }
  }
}

/** ISBN-13 for an ISBN-10 or ISBN-13, without hyphens; null for anything else. */
export function toIsbn13(value: string | null | undefined): string | null {
  const isbn = value?.replace(/[\s-]+/g, '').toUpperCase()
  if (!isbn) return null
  if (/^\d{13}$/.test(isbn)) return isbn
  if (!/^\d{9}[\dX]$/.test(isbn)) return null
  const body = `978${isbn.slice(0, 9)}`
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0)
  return `${body}${(10 - (sum % 10)) % 10}`
}

const text = (value: string | null | undefined) => value?.trim() || null
const positive = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
const names = (people: DoubanPerson[] | undefined) =>
  (people ?? []).map((person) => person.name?.trim() ?? '').filter(Boolean)

function toDoubanEdition(subject: DoubanSubjectResponse): DoubanBookEdition | null {
  const id = text(subject.id)
  const title = text(subject.title)
  if (!id || !title) return null
  return {
    id,
    title,
    subtitle: text(subject.subtitle),
    originalTitle: text(subject.originalTitle),
    authors: names(subject.authors),
    authorRefs: (subject.authors ?? []).flatMap((person) => {
      const name = person.name?.trim()
      if (!name) return []
      const id = typeof person.id === 'string' && /^\d+$/.test(person.id) ? `douban-${person.id}` : null
      return [{ name, id }]
    }),
    translators: names(subject.translators),
    publisher: text(subject.publisher),
    publishDate: text(subject.publishDate),
    pages: positive(subject.pages),
    isbn: toIsbn13(subject.isbn),
    series: text(subject.series?.name),
    rating: positive(subject.rating),
    votes: positive(subject.votes),
    coverUrl: text(subject.cover),
    summary: text(subject.summary),
  }
}

const YEAR = /^(1[5-9]\d{2}|20\d{2})(?:[-./年]|$)/

/**
 * A list row's `info` reads `author / [translator /] publisher / year` in a search and the Top 250,
 * `author / date / publisher / price` in new books: the first part names the authors, sometimes
 * with their country (`[日]`) or what they did (`著`, `原著`, `编`); the first part that starts
 * with a year dates the edition.
 */
function parseInfo(info: string | null | undefined): { authors: string[]; year: number | null } {
  const parts = (info ?? '')
    .split(' / ')
    .map((part) => part.trim())
    .filter(Boolean)
  const dated = parts.findIndex((part) => YEAR.test(part))
  const first = dated === 0 ? '' : (parts[0] ?? '')
  const authors = first
    .replace(/^[[(（【][^\])）】]*[\])）】]\s*/u, '')
    .split(/\s+/)
    .map((name) => name.replace(/(原著|主编|编著|著|编|译)$/, '').trim())
    .filter(Boolean)
    .slice(0, 1)
  const year = dated >= 0 ? parts[dated].match(YEAR)?.[1] : undefined
  return { authors, year: year ? Number(year) : null }
}

function toDoubanHits(body: DoubanListResponse | null): DoubanBookHit[] {
  return (body?.items ?? []).flatMap((item): DoubanBookHit[] => {
    const id = text(item.id)
    const title = text(item.title)
    if (!id || !/^\d+$/.test(id) || !title) return []
    return [
      {
        id,
        title,
        ...parseInfo(item.info),
        coverUrl: text(item.cover),
        rating: positive(item.rating),
        votes: positive(item.votes),
      },
    ]
  })
}

function toGoogleVolume(volume: GoogleVolume): GoogleBooksVolume | null {
  const info = volume.volumeInfo
  const id = text(volume.id)
  const title = text(info?.title)
  if (!id || !info || !title) return null
  const isbns = (info.industryIdentifiers ?? [])
    .filter((item) => item.type === 'ISBN_13' || item.type === 'ISBN_10')
    .map((item) => toIsbn13(item.identifier))
    .filter((isbn): isbn is string => Boolean(isbn))
  return {
    id,
    title,
    authors: (info.authors ?? []).map((name) => name.trim()).filter(Boolean),
    publisher: text(info.publisher),
    publishedDate: text(info.publishedDate),
    description: text(info.description),
    pageCount: positive(info.pageCount),
    averageRating: positive(info.averageRating),
    ratingsCount: positive(info.ratingsCount),
    isbns: [...new Set(isbns)],
    language: text(info.language),
    coverUrl: text(info.imageLinks?.thumbnail)?.replace(/^http:/, 'https:') ?? null,
  }
}

const DOUBAN_COVER =
  /^https:\/\/img\d+\.doubanio\.com\/view\/(?:subject|celebrity|personage)\/[a-z]+\/public\/[\w.-]+\.(?:jpe?g|png|webp)$/
const COVER_TTL_SECONDS = 30 * 24 * 60 * 60

export const bookAddonsProvider: BookAddonsProvider = {
  async doubanCover(url) {
    if (!DOUBAN_COVER.test(url)) return null
    try {
      const response = await fetch(url, {
        headers: {
          Accept: 'image/avif,image/webp,image/*',
          Referer: 'https://book.douban.com/',
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const type = response.headers.get('Content-Type') ?? ''
      if (!response.ok || !type.startsWith('image/')) {
        await response.body?.cancel()
        return null
      }
      return new Response(response.body, {
        headers: { 'Content-Type': type, 'Cache-Control': `public, max-age=${COVER_TTL_SECONDS}, immutable` },
      })
    } catch {
      return null
    }
  },
  async doubanByIsbn(baseUrl, isbn) {
    const wanted = toIsbn13(isbn)
    if (!wanted) return null
    // AirMeta answers an ISBN with a redirect to the book; Douban sends one it does not know to some
    // other book, so the answer counts only when it carries the ISBN asked for.
    const { body } = await readJson<DoubanSubjectResponse>(`${baseUrl}/isbn/${wanted}`)
    const edition = body ? toDoubanEdition(body) : null
    return edition?.isbn === wanted ? edition : null
  },
  async doubanBook(baseUrl, id) {
    const { status, body } = await readJson<DoubanSubjectResponse>(`${baseUrl}/subject/${encodeURIComponent(id)}`)
    if (status === 404) throw new BookProviderError('Book not found on Douban.', 404)
    const edition = body ? toDoubanEdition(body) : null
    if (!edition) throw new BookProviderError(`Douban Book request failed: ${status}`, 502)
    return edition
  },
  async doubanSearch(baseUrl, query, options) {
    const { body } = await readJson<DoubanListResponse>(`${baseUrl}/search?q=${encodeURIComponent(query)}`, options)
    return toDoubanHits(body)
  },
  async doubanList(baseUrl, list, start) {
    const path = list === 'top250' ? `top250?start=${start}` : 'latest'
    const { status, body } = await readJson<DoubanListResponse>(`${baseUrl}/${path}`)
    if (!body) throw new BookProviderError(`Douban Book request failed: ${status}`, 502)
    // A list row's cover is Douban's smallest; a card shows its large one.
    return toDoubanHits(body).map((hit) => ({
      ...hit,
      coverUrl: hit.coverUrl?.replace('/s/public/', '/l/public/') ?? null,
    }))
  },
  async doubanAuthorWorks(baseUrl, id, page, order) {
    const start = (page - 1) * DOUBAN_AUTHOR_PAGE_SIZE
    const query = new URLSearchParams()
    // AirMeta's mirror passes Douban's `sortby=time`: the newest book first.
    if (order === 'newest') query.set('sortby', 'time')
    if (start > 0) query.set('start', String(start))
    const search = query.toString()
    const { status, body } = await readJson<DoubanAuthorWorksResponse>(
      `${baseUrl}/author/${encodeURIComponent(id)}/books${search ? `?${search}` : ''}`,
    )
    if (status === 404) throw new BookProviderError('Author not found on Douban.', 404)
    const name = text(body?.name)
    if (!body || !name) throw new BookProviderError(`Douban Book request failed: ${status}`, 502)
    const items = toDoubanHits(body)
    const works: DoubanAuthorWorks = {
      id,
      personageId: text(body.personageId),
      name,
      total: typeof body.total === 'number' && body.total >= 0 ? body.total : start + items.length,
      pageSize: DOUBAN_AUTHOR_PAGE_SIZE,
      items,
    }
    return works
  },
  async doubanPersonage(baseUrl, id) {
    const { body } = await readJson<DoubanPersonageResponse>(`${baseUrl}/personage/${encodeURIComponent(id)}`)
    const name = text(body?.name)
    if (!body || !name) return null
    const facts = Array.isArray(body.facts) ? (body.facts as unknown[]) : []
    const born = facts.find((fact): fact is [string, string] => Array.isArray(fact) && fact[0] === '出生日期')?.[1]
    const year = born?.match(/(1[5-9]\d{2}|20\d{2})/)?.[1]
    return {
      id,
      name,
      latinName: text(body.latinName),
      photoUrl: text(body.photo),
      bio: text(body.bio),
      birthYear: year ? Number(year) : null,
    }
  },
  async googleByIsbn(baseUrl, isbn) {
    const wanted = toIsbn13(isbn)
    if (!wanted) return null
    const { body } = await readJson<GoogleVolumesResponse>(`${baseUrl}/volumes?q=isbn:${wanted}`)
    // A search by ISBN also finds volumes that only mention it; keep the one that is that edition.
    for (const volume of body?.items ?? []) {
      const found = toGoogleVolume(volume)
      if (found?.isbns.includes(wanted)) return found
    }
    return null
  },
}
