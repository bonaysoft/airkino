import { metadataBusyError } from '@server/adapters/gateways/metadata-cloud'
import {
  type AddonTarget,
  type MetadataReadOptions,
  type NovelCatalogueProvider,
  NovelProviderError,
} from '@server/usecases/ports'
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

type PartnerNovel = z.infer<typeof item>

const BOOK_ENDPOINT = /^\/books\/(qidian|jjwxc)\/[1-9][0-9]{0,15}$/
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

function readRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined
  if (/^\d+$/.test(header)) {
    const seconds = Number(header)
    return Number.isSafeInteger(seconds) ? seconds : undefined
  }
  const time = Date.parse(header)
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - Date.now()) / 1000)) : undefined
}

export function createNovelCatalogue(fetchImpl = fetch): NovelCatalogueProvider {
  async function read<T>(path: string, target: AddonTarget, schema: z.ZodType<T>, options?: MetadataReadOptions) {
    const { baseUrl, apiKey } = target
    const base = new URL(baseUrl)
    const address = `${baseUrl}${path}`
    const signal = options?.signal
    const timeout = AbortSignal.timeout(6000)
    const request: RequestInit = {
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        'User-Agent': 'Airkino/1.0',
        Accept: 'application/json',
      },
      cache: 'no-store',
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    }
    const response = await fetchImpl(address, request)
      .then(async (result) => {
        if (result.status !== 301 || !path.startsWith('/books/')) return result
        const next = URL.parse(result.headers.get('location') ?? '', address)
        if (
          !next ||
          next.origin !== base.origin ||
          next.username ||
          next.password ||
          next.search ||
          next.hash ||
          next.href === address ||
          !next.pathname.startsWith(base.pathname) ||
          !BOOK_ENDPOINT.test(next.pathname.slice(base.pathname.length))
        )
          return result
        await result.body?.cancel()
        return fetchImpl(next.href, request)
      })
      .catch(() => null)
    signal?.throwIfAborted()
    if (!response) throw new NovelProviderError('The novel catalogue could not be reached.', 502)
    if (!response.ok) {
      await response.body?.cancel()
      signal?.throwIfAborted()
      const busy = apiKey === null ? metadataBusyError(response) : null
      if (busy) {
        await options?.onBusy?.(busy.retryAfterSeconds)
        throw busy
      }
      throw new NovelProviderError(
        'The novel catalogue could not answer.',
        response.status,
        response.status === 429 ? readRetryAfter(response.headers.get('Retry-After')) : undefined,
      )
    }
    const result = schema.safeParse(await response.json().catch(() => null))
    if (!result.success) throw new NovelProviderError('The novel catalogue returned an invalid response.', 502)
    return result.data
  }

  return {
    async genres(platform, target) {
      return (await read(`/${platform}/genres`, target, z.object({ data: genres }))).data
    },
    async chart(platform, board, target, language) {
      const { data } = await read(
        `/${platform}/rankings/${encodeURIComponent(board)}`,
        target,
        z.object({ data: z.object({ entries: upstreamRanking }) }),
      )
      return data.entries.filter((novel) => novel.platform === platform).map((novel) => toItem(novel, language))
    },
    async browse(input, target, language) {
      const params = new URLSearchParams()
      if (input.genre) params.set('genre', input.genre)
      if (input.status) params.set('status', input.status === 'finished' ? 'completed' : 'ongoing')
      if (input.page) params.set('page', String(input.page))
      const result = await read(
        `/${input.platform}/books?${params}`,
        target,
        z.object({
          data: upstreamList,
          page: z.object({ number: z.number().int().min(1), last: z.number().int().min(0) }),
        }),
      )
      return {
        items: result.data.filter((novel) => novel.platform === input.platform).map((novel) => toItem(novel, language)),
        page: result.page.number,
        totalPages: result.page.last,
      }
    },
    async search(query, target, language, options) {
      const groups = await Promise.all(
        NOVEL_PLATFORMS.map(async (source) => {
          const { data } = await read(
            `/search?${new URLSearchParams({ q: query, source })}`,
            target,
            z.object({ data: upstreamList }),
            options,
          )
          return data.filter((novel) => novel.platform === source)
        }),
      )
      return groups.flat().map((novel) => toItem(novel, language))
    },
    async novel(platform, id, target, language) {
      const { data: novel } = await read(
        `/books/${platform}/${encodeURIComponent(id)}`,
        target,
        z.object({ data: upstreamNovel }),
      )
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
