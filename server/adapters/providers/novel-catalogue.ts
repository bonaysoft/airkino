import { metadataBusyError } from '@server/adapters/gateways/metadata-cloud'
import { type MetadataReadOptions, type NovelCatalogueProvider, NovelProviderError } from '@server/usecases/ports'
import { novelChapterUrl, novelMediaKey } from '@shared/novels'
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
  url: z.url({ protocol: /^https$/ }),
  attributionUrl: z.url({ protocol: /^https$/ }).nullable(),
})

type CatalogueNovel = z.infer<typeof item>
const detail = item.extend({
  latestChapter: z.object({ id: z.string(), title: z.string(), at: z.string().nullable() }).nullable(),
})
const items = z.object({ items: z.array(item) })

function localized(value: z.infer<typeof text>, language?: string): string {
  return language?.startsWith('en') ? value.en || value.zh : value.zh || value.en || ''
}

function toItem(novel: CatalogueNovel, language?: string): NovelSearchItem {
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
    url: novel.url,
    ...(novel.attributionUrl ? { attributionUrl: novel.attributionUrl } : {}),
  }
}

export function createNovelCatalogue(fetchImpl = fetch): NovelCatalogueProvider {
  async function read<T>(path: string, baseUrl: string, schema: z.ZodType<T>, options?: MetadataReadOptions) {
    const timeout = AbortSignal.timeout(15_000)
    const response = await fetchImpl(`${baseUrl}${path}`, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    }).catch(() => null)
    options?.signal?.throwIfAborted()
    if (!response) throw new NovelProviderError('The novel catalogue could not be reached.', 502)
    if (!response.ok) {
      const busy = metadataBusyError(response)
      await response.body?.cancel()
      if (busy) {
        await options?.onBusy?.(busy.retryAfterSeconds)
        throw busy
      }
      throw new NovelProviderError('The novel catalogue could not answer.', response.status)
    }
    const result = schema.safeParse(await response.json().catch(() => null))
    if (!result.success) throw new NovelProviderError('The novel catalogue returned an invalid response.', 502)
    return result.data
  }

  return {
    async genres(platform, baseUrl) {
      return (await read(`/${platform}/genres`, baseUrl, z.object({ items: z.array(text) }))).items
    },
    async chart(platform, board, baseUrl, language) {
      const result = await read(`/${platform}/charts/${encodeURIComponent(board)}`, baseUrl, items)
      return result.items.map((novel) => toItem(novel, language))
    },
    async browse(input, baseUrl, language) {
      const params = new URLSearchParams({ platform: input.platform })
      if (input.genre) params.set('genre', input.genre)
      if (input.status) params.set('status', input.status)
      if (input.page) params.set('page', String(input.page))
      const result = await read(
        `?${params}`,
        baseUrl,
        items.extend({ page: z.number().int().positive(), totalPages: z.number().int().nonnegative() }),
      )
      return { ...result, items: result.items.map((novel) => toItem(novel, language)) }
    },
    async search(query, baseUrl, language, options) {
      const result = await read(`/search?${new URLSearchParams({ q: query })}`, baseUrl, items, options)
      return result.items.map((novel) => toItem(novel, language))
    },
    async novel(platform, id, baseUrl, language) {
      const novel = await read(`/${platform}/${encodeURIComponent(id)}`, baseUrl, detail)
      if (novel.platform !== platform || novel.id !== id) {
        throw new NovelProviderError('The novel catalogue returned a different novel.', 502)
      }
      const chapter = novel.latestChapter
      return {
        ...toItem(novel, language),
        status: novel.status ?? 'serializing',
        chapterCount: novel.chapterCount,
        updatedAt: novel.updatedAt,
        latestChapter: chapter
          ? {
              id: chapter.id,
              title: chapter.title,
              publishedAt: chapter.at,
              url: novelChapterUrl(platform, id, { id: chapter.id, vip: false }),
            }
          : null,
      }
    },
  }
}
