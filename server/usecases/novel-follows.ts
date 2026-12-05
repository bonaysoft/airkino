// A followed web novel (ADR 0018, ADR 0022): a `notify` subscription told of new chapters, never
// got. novel_watches keeps what the check last saw of each followed novel, shared by its followers.

import { countNewChapters, NOVEL_CHECK_INTERVAL_MS } from '@server/domain/novel-follows'
import { novelPath, parseNovelMediaKey } from '@shared/novels'
import type { NovelChapter, NovelDetails } from '@shared/types'
import type { Deps } from './deps'
import { notify } from './notifications'
import { getNovel, listNovelChapters, novelCatalogueAccess } from './novels'
import type { NovelWatchRecord, SubscriptionsRepo } from './ports'
import { ResourceConflictError } from './resource-errors'

/** How many followed novels one check reads; the rest wait for the next. */
const CHECK_LIMIT = 100

/**
 * Before a novel is followed: a finished novel has nothing more to follow, and the first follow
 * of a novel records its newest chapter now, so only chapters that appear later are news.
 */
export async function startNovelWatch(deps: Deps, mediaKey: string, now: number): Promise<NovelDetails> {
  const novel = await getNovel(deps, mediaKey)
  if (novel.status === 'finished') throw new ResourceConflictError('A finished novel has no new chapters to follow.')
  if (!(await deps.subscriptionsRepo.getWatch(mediaKey))) {
    const chapters = await listNovelChapters(deps, mediaKey)
    await deps.subscriptionsRepo.startWatch(watchOf(mediaKey, chapters, now))
  }
  return novel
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
 * hour through AirMeta, and tells its followers once about new chapters or the end of the serial.
 * An unavailable catalogue pauses the check until the next run.
 */
export async function checkFollowedNovels(deps: Deps, origin: string | undefined, now = Date.now()) {
  const repo = deps.subscriptionsRepo
  if (!deps.novelChapterLists) return
  const access = await novelCatalogueAccess(deps)
  if (!access) return
  const due = await repo.listDueWatches(now - NOVEL_CHECK_INTERVAL_MS, CHECK_LIMIT)
  if (due.length === 0) return
  const readable = due.flatMap((watch) => {
    const novel = parseNovelMediaKey(watch.mediaKey)
    return novel ? [{ watch, novel }] : []
  })
  const lists = await deps.novelChapterLists.read(readable.map(({ novel }) => novel))
  for (const [index, { watch, novel }] of readable.entries()) {
    const chapters = lists[index] ?? null
    const details = chapters
      ? await access.catalogue.novel(novel.platform, novel.id, access.baseUrl).catch(() => null)
      : null
    await checkNovel(deps, repo, watch, details && chapters ? { novel: details, chapters } : null, origin, now)
  }
}

async function checkNovel(
  deps: Deps,
  repo: SubscriptionsRepo,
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
    await repo.recordNovelCheck({ ...watch, checkedAt: now }, 0, null)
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
    await repo.endNovelFollows(watch.mediaKey, added, now)
    await notify(deps, { event: 'novel-finished', memberIds: followers, payload }, now)
    return
  }
  await repo.recordNovelCheck(next, added, { title: novel.title, author: novel.author, coverUrl: novel.coverUrl })
  if (added > 0) await notify(deps, { event: 'new-chapter', memberIds: followers, payload }, now)
}
