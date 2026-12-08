import { z } from 'zod'
import { BookProviderError, type ComposedBookResponses, type ComposedBooks } from '../ports'
import { AIRMETA_ORIGIN, throwIfMetadataBusy } from './metadata-cloud'

const nullableText = z.string().nullable()
const nullableNumber = z.number().nullable()
const strings = z.array(z.string())
const author = z.object({ id: nullableText, name: nullableText, doubanId: nullableText.optional() })
const listItem = z.object({
  work: nullableText,
  doubanId: nullableText.optional(),
  doubanIds: strings.optional(),
  title: z.string(),
  localizedTitle: nullableText,
  authors: z.array(author).optional(),
  languages: strings.optional(),
  firstPublishYear: nullableNumber,
  coverUrl: nullableText,
  isbns13: strings,
  isbnCount: z.number().optional(),
})
export const bookPageSchema = z.object({
  items: z.array(listItem),
  pagination: z.object({ page: z.number(), pageSize: z.number(), total: nullableNumber, totalPages: nullableNumber }),
  degraded: z.boolean().optional(),
})
const pageSchema = bookPageSchema
const workSchema = listItem.extend({
  requestedId: z.string(),
  degraded: z.boolean(),
  originalTitle: nullableText,
  description: nullableText,
  subjects: strings,
  thumbnailUrl: nullableText,
  pages: nullableNumber,
  publisher: nullableText,
  series: nullableText,
  translators: strings,
  rating: z.object({ value: z.number(), count: z.number(), source: z.enum(['doubanbook', 'googlebooks']) }).nullable(),
  editions: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      year: nullableNumber,
      isbn13: nullableText,
      language: nullableText,
    }),
  ),
})

const authorSchema = z.object({
  id: z.string(),
  name: z.string(),
  alternateNames: z.array(z.string()),
  photoUrl: z.string().nullable(),
  birthYear: z.number().nullable(),
  deathYear: z.number().nullable(),
  biography: z.object({ summary: z.string(), url: z.string() }).nullable(),
})

const schemas: { [K in keyof ComposedBookResponses]: z.ZodType<ComposedBookResponses[K]> } = {
  page: pageSchema,
  work: workSchema,
  author: authorSchema,
}

export function createAirMetaBooks(origin = AIRMETA_ORIGIN, fetchImpl: typeof fetch = fetch): ComposedBooks {
  return {
    async read(kind, path, params, options) {
      const url = new URL(`/api/book/${path}`, origin)
      url.search = params.toString()
      const timeout = AbortSignal.timeout(15_000)
      const response = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
      }).catch(() => {
        options?.signal?.throwIfAborted()
        throw new BookProviderError('AirMeta books unavailable', 502)
      })
      await throwIfMetadataBusy(response, url, origin)
      if (!response.ok) {
        await response.body?.cancel()
        throw new BookProviderError('AirMeta book request failed', response.status === 422 ? 400 : response.status)
      }
      const parsed = schemas[kind].safeParse(await response.json().catch(() => null))
      if (!parsed.success) throw new BookProviderError('Invalid AirMeta book response', 502)
      return parsed.data
    },
  }
}
