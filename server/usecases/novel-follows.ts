import { countNewChapters, NOVEL_CHECK_INTERVAL_MS } from '@server/domain/novel-follows'
import { generateUuidV7 } from '@server/domain/uuidv7'
import { novelPath, parseNovelMediaKey } from '@shared/novels'
import {
  NOVEL_PLATFORMS,
  type NovelChapter,
  type NovelDetails,
  type NovelFollow,
  type NovelPlatform,
} from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import { notify } from './notifications'
import { getNovel, listNovelChapters, novelCatalogueAccess } from './novels'
import type { NovelFollowRecord, NovelFollowsRepo, NovelWatchRecord } from './ports'
import { ResourceConflictError, ResourceNotFoundError, ResourceUnavailableError } from './resource-errors'

/** How many followed novels one check reads; the rest wait for the next. */
const CHECK_LIMIT = 100

function requireRepo(deps: Deps): NovelFollowsRepo {
  if (!deps.novelFollowsRepo) throw new ResourceUnavailableError('Following novels is not configured.')
  return deps.novelFollowsRepo
}

export function toNovelFollow(record: NovelFollowRecord): NovelFollow {
  const novel = parseNovelMediaKey(record.mediaKey)
  if (!novel) throw new Error(`Not a novel: ${record.mediaKey}`)
  return {
    mediaKey: record.mediaKey,
    platform: novel.platform,
    id: novel.id,
    title: record.title,
    author: record.author,
    coverUrl: record.coverUrl,
    newChapters: record.newChapters,
    endedAt: record.endedAt === null ? null : new Date(record.endedAt).toISOString(),
    followedAt: new Date(record.createdAt).toISOString(),
  }
}

export async function listNovelFollows(deps: Deps, userId: string): Promise<NovelFollow[]> {
  return (await requireRepo(deps).listForUser(userId)).map(toNovelFollow)
}

/**
 * Follows a serializing novel. The first follow of a novel records its newest chapter now, so
 * only chapters that appear later are news. A finished novel has nothing more to follow.
 */
export async function followNovel(deps: Deps, userId: string, mediaKey: string, now = Date.now()) {
  const repo = requireRepo(deps)
  const novel = await getNovel(deps, mediaKey)
  if (novel.status === 'finished') throw new ResourceConflictError('A finished novel has no new chapters to follow.')
  if (!(await repo.getWatch(mediaKey))) {
    const chapters = await listNovelChapters(deps, mediaKey)
    await repo.startWatch(watchOf(mediaKey, chapters, now))
  }
  const record = await repo.follow({
    id: generateUuidV7(now),
    userId,
    mediaKey,
    title: novel.title,
    author: novel.author,
    coverUrl: novel.coverUrl,
    newChapters: 0,
    endedAt: null,
    createdAt: now,
  })
  return toNovelFollow(record)
}

export async function unfollowNovel(deps: Deps, userId: string, mediaKey: string): Promise<void> {
  const repo = requireRepo(deps)
  if (!(await repo.unfollow(userId, mediaKey))) throw new ResourceNotFoundError('The novel is not followed.')
  await repo.dropWatchIfUnfollowed(mediaKey)
}

/** The member opened the novel: its new chapters are no longer new to them. */
export async function markNovelSeen(deps: Deps, userId: string, mediaKey: string): Promise<void> {
  if (!(await requireRepo(deps).markSeen(userId, mediaKey))) {
    throw new ResourceNotFoundError('The novel is not followed.')
  }
}

function watchOf(mediaKey: string, chapters: NovelChapter[], now: number): NovelWatchRecord {
  const newest = chapters.at(-1)
  return {
    mediaKey,
    lastChapterId: newest?.id ?? null,
    lastChapterTitle: newest?.title ?? null,
    chapterCount: chapters.length,
    checkedAt: now,
  }
}

/**
 * The follow check: reads the chapter directory of every followed novel not checked within the
 * hour, in one batch through AirMeta, and its status from DaoSearch, and tells each novel's followers
 * once of the chapters that appeared since. A novel that turned finished is told once and ends its
 * follows. A novel that could not be read now waits an hour like the rest; one whose platform AirMeta
 * does not serve now waits for it. While DaoSearch is off, Novels is hidden and nothing is checked.
 */
export async function checkFollowedNovels(deps: Deps, origin: string | undefined, now = Date.now()) {
  const repo = deps.novelFollowsRepo
  if (!repo || !deps.novelChapterLists) return
  const access = await novelCatalogueAccess(deps)
  if (!access) return
  const due = await repo.listDueWatches(now - NOVEL_CHECK_INTERVAL_MS, CHECK_LIMIT)
  if (due.length === 0) return
  const served = await servedPlatforms(deps)
  const readable = due.flatMap((watch) => {
    const novel = parseNovelMediaKey(watch.mediaKey)
    return novel && served.has(novel.platform) ? [{ watch, novel }] : []
  })
  const lists = await deps.novelChapterLists.read(readable.map(({ novel }) => novel))
  for (const [index, { watch, novel }] of readable.entries()) {
    const chapters = lists[index] ?? null
    const details = chapters
      ? await access.catalogue.novel(novel.platform, novel.id, access.target).catch(() => null)
      : null
    await checkNovel(deps, repo, watch, details && chapters ? { novel: details, chapters } : null, origin, now)
  }
}

async function servedPlatforms(deps: Deps): Promise<Set<NovelPlatform>> {
  const platforms = new Set<NovelPlatform>()
  for (const platform of NOVEL_PLATFORMS) {
    if ((await addonSources(deps, platform))?.[platform]) platforms.add(platform)
  }
  return platforms
}

async function checkNovel(
  deps: Deps,
  repo: NovelFollowsRepo,
  watch: NovelWatchRecord,
  update: { novel: NovelDetails; chapters: NovelChapter[] } | null,
  origin: string | undefined,
  now: number,
) {
  const followers = await repo.listFollowers(watch.mediaKey)
  if (followers.length === 0) {
    await repo.dropWatchIfUnfollowed(watch.mediaKey)
    return
  }
  if (!update) {
    await repo.recordCheck({ ...watch, checkedAt: now }, 0, null)
    return
  }
  const { novel, chapters } = update
  const added = countNewChapters(watch, chapters)
  const next = chapters.length > 0 ? watchOf(watch.mediaKey, chapters, now) : { ...watch, checkedAt: now }
  const payload = {
    title: novel.title,
    count: added,
    chapter: added > 0 ? next.lastChapterTitle : null,
    link: origin ? new URL(novelPath(watch.mediaKey), origin).toString() : null,
  }
  if (novel.status === 'finished') {
    await repo.endFollows(watch.mediaKey, added, now)
    await notify(deps, { event: 'novel-finished', memberIds: followers, payload }, now)
    return
  }
  await repo.recordCheck(next, added, { title: novel.title, author: novel.author, coverUrl: novel.coverUrl })
  if (added > 0) await notify(deps, { event: 'new-chapter', memberIds: followers, payload }, now)
}
