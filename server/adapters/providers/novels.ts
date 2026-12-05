import { fetchMetadata, type MetadataDestination } from '@server/adapters/gateways/airmeta-transport'
import { throwIfMetadataBusy } from '@server/adapters/gateways/metadata-cloud'
import type { MetadataCloud, NovelChapterListsReader, NovelProvider } from '@server/usecases/ports'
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

async function read<T>(url: string, metadataOrigin?: MetadataDestination): Promise<T> {
  const response = await fetchMetadata(metadataOrigin, url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null)
  if (!response) throw new NovelProviderError('The novel platform could not be reached.', 502)
  await throwIfMetadataBusy(response, url, metadataOrigin)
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

export function createAirMetaNovels(metadataOrigin?: MetadataDestination): NovelProvider {
  return {
    async chapters(baseUrl, platform, id) {
      const list = await read<{ chapters?: AirMetaChapter[] }>(
        `${baseUrl}/${platform}/${encodeURIComponent(id)}/chapters`,
        metadataOrigin,
      )
      return toNovelChapters(platform, id, Array.isArray(list.chapters) ? list.chapters : [])
    },
  }
}

export const airMetaNovels = createAirMetaNovels()

/**
 * Followed novels' chapter directories through AirMeta's batch endpoint, at the path a single
 * novel's chapters are read from, all in one call. A list that could not be read comes back null.
 */
export function createAirMetaNovelChapterLists(cloud: Pick<MetadataCloud, 'batch'>): NovelChapterListsReader {
  return {
    async read(novels) {
      if (novels.length === 0) return []
      const answers = await cloud.batch(
        novels.map(({ platform, id }) => ({
          provider: 'novels',
          path: `${platform}/${encodeURIComponent(id)}/chapters`,
        })),
      )
      return novels.map(({ platform, id }, index) => {
        const answer = answers[index]
        if (answer?.status !== 200) return null
        const chapters = (answer.body as { chapters?: AirMetaChapter[] } | null)?.chapters
        return Array.isArray(chapters) ? toNovelChapters(platform, id, chapters) : null
      })
    },
  }
}
