import { NOVEL_CHECK_INTERVAL_MS } from '@server/domain/novel-follows'
import type { NovelChapter, NovelDetails, NovelPlatform } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  checkFollowedNovels,
  followNovel,
  listNovelFollows,
  markNovelSeen,
  toNovelFollow,
  unfollowNovel,
} from './novel-follows'
import type { NovelFollowRecord, NovelFollowsRepo, NovelWatchRecord } from './ports'
import { ResourceConflictError, ResourceNotFoundError, ResourceUnavailableError } from './resource-errors'

const notify = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('./notifications', () => ({ notify }))

const HOUR = NOVEL_CHECK_INTERVAL_MS
const T0 = Date.UTC(2026, 11, 4)

const details = (platform: NovelPlatform, id: string, overrides: Partial<NovelDetails> = {}): NovelDetails => ({
  mediaKey: `${platform}:novel:${id}`,
  platform,
  id,
  title: `书${id}`,
  author: '作者',
  coverUrl: null,
  synopsis: '',
  tags: [],
  status: 'serializing',
  words: null,
  url: '',
  chapterCount: null,
  updatedAt: null,
  latestChapter: null,
  ...overrides,
})

const chapters = (count: number): NovelChapter[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `c${index + 1}`,
    volume: null,
    title: `第${index + 1}章`,
    words: null,
    publishedAt: null,
    vip: false,
    url: '',
  }))

/** The repository's rules, kept in memory. */
function memoryRepo() {
  const follows: NovelFollowRecord[] = []
  const watches = new Map<string, NovelWatchRecord>()
  const live = (key: string) => follows.filter((item) => item.mediaKey === key && item.endedAt === null)
  const repo: NovelFollowsRepo = {
    async listForUser(userId) {
      return follows.filter((item) => item.userId === userId)
    },
    async get(userId, mediaKey) {
      return follows.find((item) => item.userId === userId && item.mediaKey === mediaKey) ?? null
    },
    async follow(record) {
      const found = follows.find((item) => item.userId === record.userId && item.mediaKey === record.mediaKey)
      if (!found) {
        follows.push({ ...record })
        return { ...record }
      }
      Object.assign(found, { title: record.title, newChapters: found.endedAt ? 0 : found.newChapters, endedAt: null })
      return { ...found }
    },
    async unfollow(userId, mediaKey) {
      const at = follows.findIndex((item) => item.userId === userId && item.mediaKey === mediaKey)
      if (at < 0) return false
      follows.splice(at, 1)
      return true
    },
    async markSeen(userId, mediaKey) {
      const found = follows.find((item) => item.userId === userId && item.mediaKey === mediaKey)
      if (found) found.newChapters = 0
      return Boolean(found)
    },
    async listFollowers(mediaKey) {
      return live(mediaKey).map((item) => item.userId)
    },
    async getWatch(mediaKey) {
      return watches.get(mediaKey) ?? null
    },
    async startWatch(record) {
      if (!watches.has(record.mediaKey)) watches.set(record.mediaKey, { ...record })
    },
    async listDueWatches(before, limit) {
      return [...watches.values()].filter((watch) => watch.checkedAt <= before).slice(0, limit)
    },
    async recordCheck(watch, added, novel) {
      watches.set(watch.mediaKey, { ...watch })
      for (const item of live(watch.mediaKey))
        Object.assign(item, novel ?? {}, { newChapters: item.newChapters + added })
    },
    async endFollows(mediaKey, added, now) {
      for (const item of live(mediaKey)) Object.assign(item, { endedAt: now, newChapters: item.newChapters + added })
      watches.delete(mediaKey)
    },
    async dropWatchIfUnfollowed(mediaKey) {
      if (live(mediaKey).length === 0) watches.delete(mediaKey)
    },
  }
  return { repo, follows, watches }
}

function setup(listed: string[] = ['qidian', 'jjwxc']) {
  const store = memoryRepo()
  const source = {
    details: new Map<string, NovelDetails>(),
    chapters: new Map<string, NovelChapter[]>(),
    unreadable: new Set<string>(),
    /** Novels DaoSearch cannot describe now. */
    undescribed: new Set<string>(),
  }
  const described = (platform: NovelPlatform, id: string) =>
    source.details.get(`${platform}:novel:${id}`) ?? details(platform, id)
  const novelCatalogue = {
    novel: vi.fn(async (platform: NovelPlatform, id: string) => {
      if (source.undescribed.has(`${platform}:novel:${id}`)) throw new Error('DaoSearch is down')
      return described(platform, id)
    }),
  }
  const novelProvider = {
    chapters: vi.fn(async (_base: string, platform: NovelPlatform, id: string) => {
      return source.chapters.get(`${platform}:novel:${id}`) ?? []
    }),
  }
  const novelChapterLists = {
    read: vi.fn(async (novels: Array<{ platform: NovelPlatform; id: string }>) =>
      novels.map(({ platform, id }) => {
        const key = `${platform}:novel:${id}`
        return source.unreadable.has(key) ? null : (source.chapters.get(key) ?? [])
      }),
    ),
  }
  const addons = [{ id: 'daosearch', enabled: true, apiKey: null, updatedAt: '' }]
  const deps = {
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => [...listed, 'daosearch'],
    },
    metadataSettingsRepo: { listAddons: async () => addons },
    novelProvider,
    novelCatalogue,
    novelChapterLists,
    novelFollowsRepo: store.repo,
  } as never as Deps
  return { deps, source, addons, novelChapterLists, novelCatalogue, ...store }
}

beforeEach(() => notify.mockClear())

describe('following a novel', () => {
  it('records the newest chapter at the first follow, so only later ones are news', async () => {
    const { deps, source, watches } = setup()
    source.chapters.set('qidian:novel:1', chapters(4))
    const follow = await followNovel(deps, 'alice', 'qidian:novel:1', T0)
    expect(follow).toEqual({
      mediaKey: 'qidian:novel:1',
      platform: 'qidian',
      id: '1',
      title: '书1',
      author: '作者',
      coverUrl: null,
      newChapters: 0,
      endedAt: null,
      followedAt: new Date(T0).toISOString(),
    })
    expect(watches.get('qidian:novel:1')).toEqual({
      mediaKey: 'qidian:novel:1',
      lastChapterId: 'c4',
      lastChapterTitle: '第4章',
      chapterCount: 4,
      checkedAt: T0,
    })
    // A second follower keeps what the check already saw.
    source.chapters.set('qidian:novel:1', chapters(6))
    await followNovel(deps, 'bob', 'qidian:novel:1', T0 + 1)
    expect(watches.get('qidian:novel:1')?.chapterCount).toBe(4)
    expect((await listNovelFollows(deps, 'bob')).map((item) => item.mediaKey)).toEqual(['qidian:novel:1'])
  })

  it('refuses a finished novel, and a follow or a novel that is not there [spec: novels/follow-ends-when-finished]', async () => {
    const { deps, source } = setup()
    source.details.set('qidian:novel:2', details('qidian', '2', { status: 'finished' }))
    await expect(followNovel(deps, 'alice', 'qidian:novel:2')).rejects.toBeInstanceOf(ResourceConflictError)
    await expect(unfollowNovel(deps, 'alice', 'qidian:novel:2')).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(markNovelSeen(deps, 'alice', 'qidian:novel:2')).rejects.toBeInstanceOf(ResourceNotFoundError)
    const bare = { ...deps, novelFollowsRepo: undefined } as Deps
    await expect(listNovelFollows(bare, 'alice')).rejects.toBeInstanceOf(ResourceUnavailableError)
    expect(() => toNovelFollow({ mediaKey: 'tmdb:movie:1' } as NovelFollowRecord)).toThrow('Not a novel')
  })

  it('stops reading a novel once nobody follows it', async () => {
    const { deps, watches } = setup()
    await followNovel(deps, 'alice', 'jjwxc:novel:3', T0)
    await followNovel(deps, 'bob', 'jjwxc:novel:3', T0)
    await unfollowNovel(deps, 'alice', 'jjwxc:novel:3')
    expect(watches.has('jjwxc:novel:3')).toBe(true)
    await unfollowNovel(deps, 'bob', 'jjwxc:novel:3')
    expect(watches.has('jjwxc:novel:3')).toBe(false)
  })
})

describe('the follow check', () => {
  it('tells the followers once per check of the chapters that appeared, at most hourly [spec: novels/follow-new-chapters]', async () => {
    const { deps, source, novelChapterLists, follows } = setup()
    source.chapters.set('qidian:novel:1', chapters(2))
    await followNovel(deps, 'alice', 'qidian:novel:1', T0)
    await followNovel(deps, 'bob', 'qidian:novel:1', T0)

    source.chapters.set('qidian:novel:1', chapters(5))
    await checkFollowedNovels(deps, 'https://airkino.test', T0 + HOUR - 1)
    expect(novelChapterLists.read).not.toHaveBeenCalled()

    source.details.set('qidian:novel:1', details('qidian', '1', { title: '新书名' }))
    await checkFollowedNovels(deps, 'https://airkino.test', T0 + HOUR)
    expect(novelChapterLists.read).toHaveBeenCalledWith([{ platform: 'qidian', id: '1' }])
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(
      deps,
      {
        event: 'new-chapter',
        memberIds: ['alice', 'bob'],
        payload: { title: '新书名', count: 3, chapter: '第5章', link: 'https://airkino.test/novels/qidian-1' },
      },
      T0 + HOUR,
    )
    expect(follows.map((item) => [item.userId, item.title, item.newChapters])).toEqual([
      ['alice', '新书名', 3],
      ['bob', '新书名', 3],
    ])

    // Nothing new an hour later: nobody is told. With no origin known, a notice carries no link.
    await checkFollowedNovels(deps, undefined, T0 + 2 * HOUR)
    expect(notify).toHaveBeenCalledTimes(1)
    source.chapters.set('qidian:novel:1', chapters(6))
    await checkFollowedNovels(deps, undefined, T0 + 3 * HOUR)
    expect(notify).toHaveBeenLastCalledWith(
      deps,
      expect.objectContaining({ payload: expect.objectContaining({ count: 1, link: null }) }),
      T0 + 3 * HOUR,
    )

    await markNovelSeen(deps, 'alice', 'qidian:novel:1')
    expect(follows.find((item) => item.userId === 'alice')?.newChapters).toBe(0)
  })

  it('tells once that the novel is finished and ends its follows [spec: novels/follow-ends-when-finished]', async () => {
    const { deps, source, follows, watches, novelChapterLists } = setup()
    await followNovel(deps, 'alice', 'qidian:novel:1', T0)
    source.details.set('qidian:novel:1', details('qidian', '1', { status: 'finished' }))
    await checkFollowedNovels(deps, 'https://airkino.test', T0 + HOUR)
    expect(notify).toHaveBeenCalledWith(
      deps,
      {
        event: 'novel-finished',
        memberIds: ['alice'],
        payload: { title: '书1', count: 0, chapter: null, link: 'https://airkino.test/novels/qidian-1' },
      },
      T0 + HOUR,
    )
    expect(follows[0]?.endedAt).toBe(T0 + HOUR)
    expect(watches.size).toBe(0)
    novelChapterLists.read.mockClear()
    await checkFollowedNovels(deps, 'https://airkino.test', T0 + 5 * HOUR)
    expect(novelChapterLists.read).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledTimes(1)
    expect((await listNovelFollows(deps, 'alice'))[0]?.endedAt).toBe(new Date(T0 + HOUR).toISOString())
  })

  it('waits an hour on a novel AirMeta could not read, and for a platform it does not serve', async () => {
    const { deps, source, watches, novelChapterLists, follows } = setup()
    await followNovel(deps, 'alice', 'qidian:novel:1', T0)
    await followNovel(deps, 'alice', 'jjwxc:novel:2', T0)
    source.unreadable.add('qidian:novel:1')
    const served = {
      ...deps,
      metadataCloud: { ...deps.metadataCloud, providers: async () => ['qidian', 'daosearch'] },
    } as Deps
    await checkFollowedNovels(served, 'https://airkino.test', T0 + HOUR)
    expect(novelChapterLists.read).toHaveBeenCalledWith([{ platform: 'qidian', id: '1' }])
    expect(watches.get('qidian:novel:1')?.checkedAt).toBe(T0 + HOUR)
    expect(watches.get('jjwxc:novel:2')?.checkedAt).toBe(T0)
    expect(follows[0]?.title).toBe('书1')
    expect(notify).not.toHaveBeenCalled()
  })

  it('does nothing while DaoSearch is off, and waits on a novel DaoSearch cannot describe now', async () => {
    const { deps, source, addons, watches, novelChapterLists } = setup()
    await followNovel(deps, 'alice', 'qidian:novel:1', T0)
    addons[0] = { ...addons[0], enabled: false } as (typeof addons)[number]
    source.chapters.set('qidian:novel:1', chapters(3))
    await checkFollowedNovels(deps, 'https://airkino.test', T0 + HOUR)
    expect(novelChapterLists.read).not.toHaveBeenCalled()
    expect(watches.get('qidian:novel:1')?.checkedAt).toBe(T0)

    addons[0] = { ...addons[0], enabled: true } as (typeof addons)[number]
    source.undescribed.add('qidian:novel:1')
    await checkFollowedNovels(deps, 'https://airkino.test', T0 + HOUR)
    expect(watches.get('qidian:novel:1')).toMatchObject({ checkedAt: T0 + HOUR, chapterCount: 0 })
    expect(notify).not.toHaveBeenCalled()
  })

  it('drops the watch of a novel whose followers are gone, and does nothing without the pieces it needs', async () => {
    const { deps, watches, novelChapterLists, follows } = setup()
    await followNovel(deps, 'alice', 'qidian:novel:1', T0)
    follows.length = 0
    await checkFollowedNovels(deps, 'https://airkino.test', T0 + HOUR)
    expect(watches.size).toBe(0)
    novelChapterLists.read.mockClear()
    await checkFollowedNovels(deps, 'https://airkino.test', T0 + 2 * HOUR)
    expect(novelChapterLists.read).not.toHaveBeenCalled()
    await expect(
      checkFollowedNovels({ ...deps, novelChapterLists: undefined } as Deps, undefined, T0),
    ).resolves.toBeUndefined()
  })
})
