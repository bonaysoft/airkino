import {
  type BookAddonsProvider,
  BookProviderError,
  type DoubanBookEdition,
  type DoubanBookHit,
  type GoogleBooksVolume,
} from '@server/usecases/ports'

// Both add to a book page or a search; a slow answer is skipped rather than waited on.
const TIMEOUT_MS = 6000

interface DoubanPerson {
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

interface DoubanSearchResponse {
  items?: Array<{
    id?: string
    title?: string
    cover?: string | null
    rating?: number | null
    votes?: number | null
    info?: string | null
  }>
}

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

async function readJson<T>(url: string): Promise<{ status: number; body: T | null }> {
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return { status: response.status, body: null }
    }
    return { status: response.status, body: (await response.json()) as T }
  } catch {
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

/**
 * A search hit's `info` reads `author / [translator /] publisher / year`; the first part names the
 * authors, sometimes with what they did (`著`, `原著`, `编`).
 */
function parseInfo(info: string | null | undefined): { authors: string[]; year: number | null } {
  const parts = (info ?? '')
    .split(' / ')
    .map((part) => part.trim())
    .filter(Boolean)
  const last = parts.at(-1)?.match(/^(1[5-9]\d{2}|20\d{2})/)
  const first = parts.length > (last ? 1 : 0) ? parts[0] : ''
  const authors = first
    .split(/\s+/)
    .map((name) => name.replace(/(原著|主编|编著|著|编|译)$/, '').trim())
    .filter(Boolean)
    .slice(0, 1)
  return { authors, year: last ? Number(last[1]) : null }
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
  /^https:\/\/img\d+\.doubanio\.com\/view\/(?:subject|celebrity)\/[a-z]+\/public\/[\w.-]+\.(?:jpe?g|png|webp)$/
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
  async doubanSearch(baseUrl, query) {
    const { body } = await readJson<DoubanSearchResponse>(`${baseUrl}/search?q=${encodeURIComponent(query)}`)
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
