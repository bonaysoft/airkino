import type { NovelProvider } from '@server/usecases/ports'
import { NovelProviderError } from '@server/usecases/ports'
import { novelChapterUrl } from '@shared/novels'
import type { NovelChapter, NovelPlatform } from '@shared/types'

// AirMeta reads each platform at one page a second and may queue a read for five, so an uncached
// novel can take several seconds.
const TIMEOUT_MS = 15_000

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
  async chapters(baseUrl, platform, id) {
    const list = await read<{ chapters?: AirMetaChapter[] }>(`${baseUrl}/novels/${encodeURIComponent(id)}/chapters`)
    return toNovelChapters(platform, id, Array.isArray(list.chapters) ? list.chapters : [])
  },
}
