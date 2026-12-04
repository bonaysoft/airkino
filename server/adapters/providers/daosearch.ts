import { type NovelCatalogueProvider, NovelProviderError } from '@server/usecases/ports'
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

const upstreamNovel = z
  .object({
    source: item.shape.platform,
    source_book_id: item.shape.id,
    url: item.shape.attributionUrl,
    title: text,
    author: text.nullish(),
    cover_url: item.shape.coverUrl.optional(),
    synopsis_zh: z.string().nullish(),
    synopsis_en: z.string().nullish(),
    synopsis_excerpt: z.string().nullish(),
    tags: z.array(text).nullish(),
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

const upstreamList = z.array(upstreamNovel)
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

async function decode<T>(pending: Promise<Response> | undefined, schema: z.ZodType<T>): Promise<T> {
  const response = await pending?.catch(() => null)
  if (!response) throw new NovelProviderError('The novel catalogue could not be reached.', 502)
  if (!response.ok) {
    await response.body?.cancel()
    throw new NovelProviderError('The novel catalogue could not answer.', response.status)
  }
  const result = schema.safeParse(await response.json().catch(() => null))
  if (!result.success) throw new NovelProviderError('The novel catalogue returned an invalid response.', 502)
  return result.data
}

/** Use the private AirMeta binding for managed requests and never forward an instance's key to it. */
export function createNovelCatalogue(binding?: Pick<Fetcher, 'fetch'>, fetchImpl = fetch): NovelCatalogueProvider {
  function managed<T>(path: string, schema: z.ZodType<T>) {
    return decode(binding?.fetch(`https://airmeta.internal${path}`), schema)
  }

  function personal<T>(path: string, key: string, schema: z.ZodType<T>) {
    return decode(
      fetchImpl(`https://daosearch.io/api/v1${path}`, {
        headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'Airkino/1.0', Accept: 'application/json' },
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
      }),
      schema,
    )
  }

  return {
    async managed() {
      return (
        Boolean(binding) &&
        ((await managed('/availability', z.object({ managed: z.boolean() })).catch(() => null))?.managed ?? false)
      )
    },
    async genres(platform, key) {
      return key
        ? (await personal(`/${platform}/genres`, key, z.object({ data: genres }))).data
        : (await managed(`/genres?${new URLSearchParams({ platform })}`, z.object({ items: genres }))).items
    },
    async chart(platform, board, key, language) {
      const name = encodeURIComponent(board)
      const novels = key
        ? (
            await personal(
              `/${platform}/rankings/${name}`,
              key,
              z.object({
                data: z.object({ entries: z.array(z.object({ book: upstreamNovel })) }),
              }),
            )
          ).data.entries.map(({ book }) => book)
        : (await managed(`/charts/${platform}/${name}`, list)).items
      return novels.filter((novel) => novel.platform === platform).map((novel) => toItem(novel, language))
    },
    async browse(input, key, language) {
      const params = new URLSearchParams()
      if (input.genre) params.set('genre', input.genre)
      if (input.status) params.set('status', input.status === 'finished' ? 'completed' : 'ongoing')
      if (input.page) params.set('page', String(input.page))
      if (key) {
        const result = await personal(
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
      const result = await managed(`/novels?${params}`, page)
      return { ...result, items: result.items.map((novel) => toItem(novel, language)) }
    },
    async search(query, key, language) {
      const items = key
        ? (
            await Promise.all(
              NOVEL_PLATFORMS.map(async (source) =>
                (
                  await personal(
                    `/search?${new URLSearchParams({ q: query, source })}`,
                    key,
                    z.object({ data: upstreamList }),
                  )
                ).data.filter((novel) => novel.platform === source),
              ),
            )
          ).flat()
        : (await managed(`/search?${new URLSearchParams({ q: query })}`, list)).items
      return items.map((novel) => toItem(novel, language))
    },
    async novel(platform, id, key, language) {
      const identity = `${platform}/${encodeURIComponent(id)}`
      const novel = key
        ? (await personal(`/books/${identity}`, key, z.object({ data: upstreamNovel }))).data
        : await managed(`/novels/${identity}`, item)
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
