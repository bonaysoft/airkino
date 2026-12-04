import { buildMediaKey, getMediaKeyLibraryKind, parseMediaKey } from './media-key'
import { NOVEL_PLATFORMS, type NovelPlatform } from './types'

export const NOVEL_CHART_IDS = [
  'qidian-monthly-tickets',
  'jjwxc-monthly',
  'qidian-bestsellers',
  'jjwxc-quarterly',
  'qidian-new-books',
  'jjwxc-all-time',
] as const

export type NovelChartId = (typeof NOVEL_CHART_IDS)[number]

// A web novel is addressed by the platform it first appeared on and that platform's id (ADR 0018):
// `qidian:novel:1010868264` as a media key, `/novels/qidian-1010868264` as a page. Both platforms
// number their novels, so an id is digits.

export function isNovelPlatform(value: string): value is NovelPlatform {
  return (NOVEL_PLATFORMS as readonly string[]).includes(value)
}

export function novelMediaKey(platform: NovelPlatform, id: string): string {
  return buildMediaKey({ provider: platform, resourceType: 'novel', id })
}

/** The platform and id of a novel's media key; null for anything else. */
export function parseNovelMediaKey(value: string): { platform: NovelPlatform; id: string } | null {
  const parts = parseMediaKey(value)
  if (!parts || getMediaKeyLibraryKind(value) !== 'novel' || !isNovelPlatform(parts.provider)) return null
  return { platform: parts.provider, id: parts.id }
}

/** The novel's page in Airkino: `/novels/<platform>-<id>`. */
export function novelPath(mediaKey: string): string {
  const novel = parseNovelMediaKey(mediaKey)
  if (!novel) throw new Error(`Not a novel: ${mediaKey}`)
  return `/novels/${novel.platform}-${novel.id}`
}

/** The media key a novel page's `<platform>-<id>` names; null when it names no novel. */
export function novelKeyFromSlug(slug: string): string | null {
  const match = /^([a-z]+)-([0-9]+)$/.exec(slug)
  if (!match || !isNovelPlatform(match[1])) return null
  const key = novelMediaKey(match[1], match[2])
  return parseNovelMediaKey(key) ? key : null
}

/** The novel's own page on its platform. */
export function novelPlatformUrl(platform: NovelPlatform, id: string): string {
  return platform === 'qidian'
    ? `https://www.qidian.com/book/${id}/`
    : `https://www.jjwxc.net/onebook.php?novelid=${id}`
}

/** Where a chapter is read on its platform; 晋江 serves its paid chapters from another page. */
export function novelChapterUrl(
  platform: NovelPlatform,
  novelId: string,
  chapter: { id: string; vip: boolean },
): string {
  if (platform === 'qidian') return `https://www.qidian.com/chapter/${novelId}/${chapter.id}/`
  const page = chapter.vip ? 'https://my.jjwxc.net/onebook_vip.php' : 'https://www.jjwxc.net/onebook.php'
  return `${page}?novelid=${novelId}&chapterid=${chapter.id}`
}
