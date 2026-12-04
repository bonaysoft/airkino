import type { NovelProvider } from '@server/usecases/ports'
import { NovelProviderError } from '@server/usecases/ports'
import { novelChapterUrl, novelMediaKey, novelPlatformUrl } from '@shared/novels'
import type { NovelChapter, NovelDetails, NovelPlatform, NovelSearchItem, NovelStatus } from '@shared/types'

// AirMeta reads each platform at one page a second and may queue a read for five, so an uncached
// novel can take several seconds.
const TIMEOUT_MS = 15_000

/** A novel in the one shape AirMeta serves both platforms in (AirMeta ADR 0007). */
interface AirMetaNovel {
  id?: string
  title?: string
  author?: { id?: string | null; name?: string }
  cover?: string | null
  synopsis?: string
  tags?: string[]
  status?: NovelStatus | null
  words?: number | null
  chapterCount?: number | null
  updatedAt?: string | null
  latestChapter?: { id?: string; title?: string; at?: string | null } | null
}

interface AirMetaChapter {
  id?: string
  volume?: string | null
  title?: string
  words?: number | null
  at?: string | null
  vip?: boolean
}

async function read<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null)
  if (!response) throw new NovelProviderError('The novel platform could not be reached.', 502)
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 404) throw new NovelProviderError('Novel not found.', 404)
    throw new NovelProviderError(`The novel platform answered ${response.status}.`, 502)
  }
  return (await response.json()) as T
}

const status = (value: unknown): NovelStatus | null => (value === 'serializing' || value === 'finished' ? value : null)

/** A novel as AirMeta lists it, or null when it lacks an id or a title. */
export function toNovelSearchItem(platform: NovelPlatform, novel: AirMetaNovel): NovelSearchItem | null {
  if (!novel.id || !/^[0-9]+$/.test(novel.id) || !novel.title) return null
  return {
    mediaKey: novelMediaKey(platform, novel.id),
    platform,
    id: novel.id,
    title: novel.title,
    author: novel.author?.name ?? '',
    coverUrl: novel.cover || null,
    synopsis: novel.synopsis ?? '',
    tags: Array.isArray(novel.tags) ? novel.tags.filter((tag) => typeof tag === 'string') : [],
    status: status(novel.status),
    words: typeof novel.words === 'number' ? novel.words : null,
    url: novelPlatformUrl(platform, novel.id),
  }
}

export function toNovelDetails(platform: NovelPlatform, novel: AirMetaNovel): NovelDetails {
  const item = toNovelSearchItem(platform, novel)
  if (!item) throw new NovelProviderError('The novel platform answered a novel without an id or a title.', 502)
  const latest = novel.latestChapter
  return {
    ...item,
    status: item.status ?? 'serializing',
    chapterCount: typeof novel.chapterCount === 'number' ? novel.chapterCount : null,
    updatedAt: novel.updatedAt ?? null,
    latestChapter:
      latest?.id && latest.title
        ? {
            id: latest.id,
            title: latest.title,
            publishedAt: latest.at ?? null,
            url: novelChapterUrl(platform, item.id, { id: latest.id, vip: false }),
          }
        : null,
  }
}

/** The chapters in their order, each linked to where it is read on its platform. */
export function toNovelChapters(platform: NovelPlatform, novelId: string, chapters: AirMetaChapter[]): NovelChapter[] {
  return chapters.flatMap((chapter) =>
    chapter.id && chapter.title
      ? [
          {
            id: chapter.id,
            volume: chapter.volume || null,
            title: chapter.title,
            words: typeof chapter.words === 'number' ? chapter.words : null,
            publishedAt: chapter.at ?? null,
            vip: chapter.vip === true,
            url: novelChapterUrl(platform, novelId, { id: chapter.id, vip: chapter.vip === true }),
          },
        ]
      : [],
  )
}

export const airMetaNovels: NovelProvider = {
  async novel(baseUrl, platform, id) {
    return toNovelDetails(platform, await read<AirMetaNovel>(`${baseUrl}/novels/${encodeURIComponent(id)}`))
  },
  async chapters(baseUrl, platform, id) {
    const list = await read<{ chapters?: AirMetaChapter[] }>(`${baseUrl}/novels/${encodeURIComponent(id)}/chapters`)
    return toNovelChapters(platform, id, Array.isArray(list.chapters) ? list.chapters : [])
  },
  async chart(baseUrl, platform, name) {
    const list = await read<{ items?: AirMetaNovel[] }>(`${baseUrl}/charts/${encodeURIComponent(name)}`)
    if (!Array.isArray(list.items)) throw new NovelProviderError('The novel platform returned an invalid chart.', 502)
    const items = new Map<string, NovelSearchItem>()
    for (const entry of list.items) {
      const novel = toNovelSearchItem(platform, entry)
      if (novel && !items.has(novel.mediaKey)) items.set(novel.mediaKey, novel)
    }
    return [...items.values()]
  },
  async search(baseUrl, platform, query) {
    const params = new URLSearchParams({ q: query })
    const list = await read<{ items?: AirMetaNovel[] }>(`${baseUrl}/search?${params}`)
    return (Array.isArray(list.items) ? list.items : []).flatMap((novel) => toNovelSearchItem(platform, novel) ?? [])
  },
}
