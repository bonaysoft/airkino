import { metadataBusyError } from '@server/adapters/gateways/metadata-cloud'
import { type MetadataReadOptions, type NovelCatalogueProvider, NovelProviderError } from '@server/usecases/ports'
import { novelMediaKey, novelPlatformUrl } from '@shared/novels'
import { NOVEL_PLATFORMS, type NovelSearchItem } from '@shared/types'
import { z } from 'zod'

const text = z.object({ zh: z.string(), en: z.string().nullable() })
const item = z.object({
  platform: z.enum(NOVEL_PLATFORMS),
  id: z.string().regex(/^[1-9][0-9]{0,15}$/),
  title: text,
  author: text,
  synopsis: text,
  coverUrl: z.url({ protocol: /^https?$/ }).nullable(),
  tags: z.array(text),
  status: z.enum(['serializing', 'finished']).nullable(),
  words: z.number().nullable(),
  chapterCount: z.number().nullable(),
  updatedAt: z.string().nullable(),
  attributionUrl: z.url({ protocol: /^https$/, hostname: /(^|\.)daosearch\.io$/ }),
})
const page = z.object({ items: z.array(item), page: z.number().int().min(1), totalPages: z.number().int().min(0) })

type PartnerNovel = z.infer<typeof item>

const DAOSEARCH_ORIGIN = 'https://daosearch.io'
const BOOK_ENDPOINT = /^\/api\/v1\/books\/(qidian|jjwxc)\/[1-9][0-9]{0,15}$/
const upstreamText = z
  .object({ zh: z.string().nullish(), en: z.string().nullish() })
  .transform(({ zh, en }) => ({ zh: zh ?? '', en: en ?? null }))

const upstreamNovel = z
  .object({
    source: item.shape.platform,
    source_book_id: item.shape.id,
    url: item.shape.attributionUrl,
    title: upstreamText.refine(({ zh, en }) => Boolean(zh.trim() || en?.trim())),
    author: upstreamText.nullish(),
    cover_url: item.shape.coverUrl.optional(),
    synopsis_zh: z.string().nullish(),
    synopsis_en: z.string().nullish(),
    synopsis_excerpt: z.string().nullish(),
    tags: z.array(upstreamText).nullish(),
    status: z.string().nullish(),
    word_count: z.number().nullish(),
    chapter_count: z.number().nullish(),
    updated_at: z.string().nullish(),
  })
  .transform(
    (novel): PartnerNovel => ({
      platform: novel.source,
      id: novel.source_book_id,
      title: novel.title,
      author: novel.author ?? { zh: '', en: null },
      coverUrl: novel.cover_url ?? null,
      synopsis: { zh: novel.synopsis_zh ?? '', en: novel.synopsis_en ?? novel.synopsis_excerpt ?? null },
      tags: novel.tags ?? [],
      status: novel.status === 'completed' ? 'finished' : novel.status === 'ongoing' ? 'serializing' : null,
      words: novel.word_count ?? null,
      chapterCount: novel.chapter_count ?? null,
      updatedAt: novel.updated_at ?? null,
      attributionUrl: novel.url,
    }),
  )

function readableNovels(rows: unknown[]): PartnerNovel[] {
  return rows.flatMap((row) => {
    const parsed = upstreamNovel.safeParse(row)
    return parsed.success ? [parsed.data] : []
  })
}

const upstreamList = z.array(z.unknown()).transform(readableNovels)
const rankedBook = z.object({ book: z.unknown() })
const upstreamRanking = z
  .array(z.unknown())
  .transform((rows) => readableNovels(rows.map((row) => rankedBook.safeParse(row).data?.book)))
const list = z.object({ items: z.array(item) })
const genres = z.array(text)

function localized(value: z.infer<typeof text>, language: string | undefined): string {
  return language?.startsWith('en') ? value.en || value.zh : value.zh || value.en || ''
}

function toItem(novel: PartnerNovel, language?: string): NovelSearchItem {
  return {
    mediaKey: novelMediaKey(novel.platform, novel.id),
    platform: novel.platform,
    id: novel.id,
    title: localized(novel.title, language),
    author: localized(novel.author, language),
    coverUrl: novel.coverUrl,
    synopsis: localized(novel.synopsis, language),
    tags: novel.tags.map((tag) => localized(tag, language)),
    status: novel.status,
    words: novel.words,
    url: novelPlatformUrl(novel.platform, novel.id),
    attributionUrl: novel.attributionUrl,
  }
}

async function decode<T>(
  pending: Promise<Response> | undefined,
  schema: z.ZodType<T>,
  options?: MetadataReadOptions,
): Promise<T> {
  const response = await pending?.catch(() => null)
  options?.signal?.throwIfAborted()
  if (!response) throw new NovelProviderError('The novel catalogue could not be reached.', 502)
  if (!response.ok) {
    await response.body?.cancel()
    options?.signal?.throwIfAborted()
    const fromAirMeta = !response.url || new URL(response.url).origin === 'https://airmeta.internal'
    const busy = fromAirMeta && options?.onBusy ? metadataBusyError(response) : null
    if (busy) options?.onBusy?.(busy.retryAfterSeconds)
    throw new NovelProviderError('The novel catalogue could not answer.', response.status)
  }
  const result = schema.safeParse(await response.json().catch(() => null))
  if (!result.success) throw new NovelProviderError('The novel catalogue returned an invalid response.', 502)
  return result.data
}

/** Use the private AirMeta binding for proxy requests and never forward an instance's key to it. */
// The private binding and DaoSearch HTTP API use different wire formats for the same catalogue operations.
export function createNovelCatalogue(binding?: Pick<Fetcher, 'fetch'>, fetchImpl = fetch): NovelCatalogueProvider {
  function throughAirMeta<T>(path: string, schema: z.ZodType<T>, options?: MetadataReadOptions) {
    return decode(binding?.fetch(`https://airmeta.internal${path}`, { signal: options?.signal }), schema, options)
  }

  function direct<T>(path: string, key: string, schema: z.ZodType<T>, signal?: AbortSignal) {
    const address = `${DAOSEARCH_ORIGIN}/api/v1${path}`
    const timeout = AbortSignal.timeout(6000)
    const options: RequestInit = {
      headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'Airkino/1.0', Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }
    const response = fetchImpl(address, options).then(async (result) => {
      if (result.status !== 301 || !path.startsWith('/books/')) return result
      const next = URL.parse(result.headers.get('location') ?? '', address)
      if (
        !next ||
        next.origin !== DAOSEARCH_ORIGIN ||
        next.username ||
        next.password ||
        next.search ||
        next.hash ||
        next.href === address ||
        !BOOK_ENDPOINT.test(next.pathname)
      )
        return result
      await result.body?.cancel()
      return fetchImpl(next.href, options)
    })
    return decode(response, schema, { signal })
  }

  return {
    async proxyAvailable(options) {
      return (
        Boolean(binding) &&
        ((await throughAirMeta('/availability', z.object({ managed: z.boolean() }), options).catch(() => null))
          ?.managed ??
          false)
      )
    },
    async genres(platform, key) {
      return key
        ? (await direct(`/${platform}/genres`, key, z.object({ data: genres }))).data
        : (await throughAirMeta(`/genres?${new URLSearchParams({ platform })}`, z.object({ items: genres }))).items
    },
    async chart(platform, board, key, language) {
      const name = encodeURIComponent(board)
      const novels = key
        ? (
            await direct(
              `/${platform}/rankings/${name}`,
              key,
              z.object({
                data: z.object({ entries: upstreamRanking }),
              }),
            )
          ).data.entries
        : (await throughAirMeta(`/charts/${platform}/${name}`, list)).items
      return novels.filter((novel) => novel.platform === platform).map((novel) => toItem(novel, language))
    },
    async browse(input, key, language) {
      const params = new URLSearchParams()
      if (input.genre) params.set('genre', input.genre)
      if (input.status) params.set('status', input.status === 'finished' ? 'completed' : 'ongoing')
      if (input.page) params.set('page', String(input.page))
      if (key) {
        const result = await direct(
          `/${input.platform}/books?${params}`,
          key,
          z.object({
            data: upstreamList,
            page: z.object({ number: z.number().int().min(1), last: z.number().int().min(0) }),
          }),
        )
        return {
          items: result.data
            .filter((novel) => novel.platform === input.platform)
            .map((novel) => toItem(novel, language)),
          page: result.page.number,
          totalPages: result.page.last,
        }
      }
      params.set('platform', input.platform)
      const result = await throughAirMeta(`/novels?${params}`, page)
      return { ...result, items: result.items.map((novel) => toItem(novel, language)) }
    },
    async search(query, key, language, options) {
      const items = key
        ? (
            await Promise.all(
              NOVEL_PLATFORMS.map(async (source) =>
                (
                  await direct(
                    `/search?${new URLSearchParams({ q: query, source })}`,
                    key,
                    z.object({ data: upstreamList }),
                    options?.signal,
                  )
                ).data.filter((novel) => novel.platform === source),
              ),
            )
          ).flat()
        : (await throughAirMeta(`/search?${new URLSearchParams({ q: query })}`, list, options)).items
      return items.map((novel) => toItem(novel, language))
    },
    async novel(platform, id, key, language) {
      const identity = `${platform}/${encodeURIComponent(id)}`
      const novel = key
        ? (await direct(`/books/${identity}`, key, z.object({ data: upstreamNovel }))).data
        : await throughAirMeta(`/novels/${identity}`, item)
      return {
        ...toItem(novel, language),
        status: novel.status ?? 'serializing',
        chapterCount: novel.chapterCount,
        updatedAt: novel.updatedAt,
        latestChapter: null,
      }
    },
  }
}
