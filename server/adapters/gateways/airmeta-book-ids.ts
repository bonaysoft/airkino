import type { BookIdMap, BookIdMatch, MetadataCloud } from '@server/usecases/ports'

interface IdsAnswer {
  openlibrary?: { work?: unknown; author?: unknown } | null
  isbn13?: unknown
  title?: unknown
  author?: unknown
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : null)

function toMatch(body: IdsAnswer | null): BookIdMatch | undefined {
  if (!body || typeof body !== 'object') return undefined
  const work = text(body.openlibrary?.work)
  return {
    openLibraryWork: work && /^OL[0-9]+W$/.test(work) ? work : null,
    isbn13: Array.isArray(body.isbn13) ? body.isbn13.filter((isbn): isbn is string => typeof isbn === 'string') : [],
    title: text(body.title),
    author: text(body.author),
  }
}

/**
 * AirMeta's `GET /v1/ids/{isbn|douban}/{work|author}/{id}`, read through its batch endpoint: which
 * Open Library work an ISBN or a Douban book is, and which Open Library author a Douban author is.
 * Airkino matches no names itself.
 */
export function createAirMetaBookIds(cloud: Pick<MetadataCloud, 'batch'>): BookIdMap {
  return {
    async match(query) {
      const [result] = await cloud.batch([
        { provider: 'ids', path: `${query.source}/work/${encodeURIComponent(query.id)}` },
      ])
      if (!result || result.status === 404 || result.status === 400) return result ? null : undefined
      if (result.status !== 200) return undefined
      return toMatch(result.body as IdsAnswer | null)
    },
    async matchAuthor(query) {
      const [result] = await cloud.batch([
        { provider: 'ids', path: `${query.source}/author/${encodeURIComponent(query.id)}` },
      ])
      if (!result || result.status === 404 || result.status === 400) return result ? null : undefined
      if (result.status !== 200) return undefined
      const body = result.body as IdsAnswer | null
      if (!body || typeof body !== 'object') return undefined
      const author = text(body.openlibrary?.author)
      return author && /^OL[0-9]+A$/.test(author) ? author : null
    },
  }
}
