import { MetadataBusyError } from '@server/kernel/errors'
import { createMemorySiteSettings } from '@server/modules/platform'
import { memorySubscriptions } from '@server/test-support/memory-subscriptions'
import type { BookSearchItem, MediaSeasonSummary } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import type { NewRequestRecord, RequestRecord, SubscriptionRecord } from './ports'
import { checkSubscriptions, SUBSCRIPTION_CHECK_MS } from './subscription-check'

const notify = vi.hoisted(() => vi.fn(async () => {}))
const notifyRequest = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('./notifications', () => ({ notifyRequest, notifyDownloadCompleted: vi.fn() }))
vi.mock('@server/modules/notifications', async (original) => ({
  ...(await original<typeof import('@server/modules/notifications')>()),
  notify,
}))
vi.mock('@server/modules/metadata', async (original) => ({
  ...(await original<typeof import('@server/modules/metadata')>()),
  resolveMusicTargets: vi.fn(async () => ({})),
}))
vi.mock('./title-summaries', async (original) => ({
  ...(await original<typeof import('./title-summaries')>()),
  warmTitleSummaries: vi.fn(),
}))
const authorWorks = vi.hoisted(() => ({ value: null as BookSearchItem[] | null }))
vi.mock('./author-follows', async (original) => ({
  ...(await original<typeof import('./author-follows')>()),
  readAuthorWorks: vi.fn(async () => authorWorks.value),
}))
const series = vi.hoisted(() => ({ seasons: [] as MediaSeasonSummary[] }))
vi.mock('./subscriptions', async (original) => ({
  ...(await original<typeof import('./subscriptions')>()),
  readSeries: vi.fn(async () => ({
    display: { title: 'Severance', subtitle: null, imageUrl: 'https://img.test/severance.jpg' },
    seasons: series.seasons,
  })),
}))

const DAY = 24 * 60 * 60 * 1000
const FOLLOWED = Date.parse('2026-06-01T08:00:00.000Z')
const ARTIST = 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711'
const AUTHOR = 'openlibrary:author:OL31353A'
const SERIES = 'tmdb:tv:95396'
const ids = new Map<string, string>()
/** A MusicBrainz id for a test name, the same for the same name. */
const mbid = (name: string) => {
  if (!ids.has(name)) ids.set(name, `00000000-0000-4000-8000-${String(ids.size + 1).padStart(12, '0')}`)
  return ids.get(name) as string
}
const album = (
  id: string,
  firstReleaseDate: string,
  kind: { primaryType?: string; secondaryTypes?: string[]; appearance?: boolean } = {},
) => ({
  mediaKey: `musicbrainz:release-group:${mbid(id)}`,
  title: `Album ${id}`,
  releaseYear: firstReleaseDate.slice(0, 4),
  firstReleaseDate,
  primaryType: kind.primaryType ?? 'Album',
  secondaryTypes: kind.secondaryTypes ?? [],
  appearance: kind.appearance ?? false,
  coverArt: { frontUrl: null, frontThumbnailUrl: `https://covers.test/${id}.jpg` },
})
const book = (id: string, year: number): BookSearchItem => ({
  mediaKey: `openlibrary:work:${id}`,
  title: `Book ${id}`,
  authors: ['Ursula K. Le Guin'],
  languages: [],
  firstPublishYear: year,
  coverUrl: null,
  isbnCandidates: [],
  editionKeys: [],
  aliases: [],
})
const season = (seasonNumber: number, airDate: string | null): MediaSeasonSummary => ({
  id: seasonNumber,
  seasonNumber,
  title: `Season ${seasonNumber}`,
  overview: '',
  posterUrl: null,
  airDate,
  episodeCount: 10,
  rating: null,
})

/** Requests kept in memory with one open request per work, as the repository keeps them. */
function memoryRequests() {
  const rows: Array<RequestRecord & { deleted: boolean }> = []
  const open = (row: RequestRecord & { deleted: boolean }) =>
    !row.deleted && (row.status === 'pending' || row.status === 'approved')
  return {
    rows,
    async create(input: NewRequestRecord) {
      const bookFormat = input.bookFormat ?? null
      if (
        rows.some(
          (row) =>
            open(row) &&
            row.mediaKey === input.mediaKey &&
            row.seasonNumber === input.seasonNumber &&
            row.bookFormat === bookFormat,
        )
      ) {
        return null
      }
      const record = {
        ...input,
        bookFormat,
        subscriptionId: input.subscriptionId ?? null,
        requesterName: input.requestedByUserId,
        status: input.status ?? 'pending',
        createdAt: input.createdAt,
        nextSearchAt: null as number | null,
        deleted: false,
      } as RequestRecord & { deleted: boolean }
      rows.push(record)
      return record
    },
    async listMadeSince(userId: string, since: number) {
      return rows.filter((row) => !row.deleted && row.requestedByUserId === userId && row.createdAt >= since)
    },
    async listForRequester(userId: string, keys: readonly string[], options: { includeWithdrawn?: boolean } = {}) {
      return rows.filter(
        (row) =>
          row.requestedByUserId === userId && keys.includes(row.mediaKey) && (options.includeWithdrawn || !row.deleted),
      )
    },
    async setFulfilment(id: string, patch: { nextSearchAt: number | null }) {
      const row = rows.find((item) => item.id === id)
      if (row) row.nextSearchAt = patch.nextSearchAt
    },
    async adoptForSubscription(subscriptionId: string, ids: readonly string[]) {
      for (const row of rows)
        if (ids.includes(row.id) && row.subscriptionId === null) row.subscriptionId = subscriptionId
    },
  }
}

function setup(options: { admins?: string[]; quota?: number | null; autoApprove?: boolean } = {}) {
  const subscriptions = memorySubscriptions(new Set(options.admins ?? []))
  const requests = memoryRequests()
  const heldAlbums = new Set<string>()
  const heldBooks: Array<{ book: { bookKey: string }; format: 'ebook' | 'audiobook' }> = []
  const artist = vi.fn(async () => ({ albums: albums.value }))
  const albums = { value: [] as ReturnType<typeof album>[] }
  const quota = options.quota ?? null
  const deps = {
    subscriptionsRepo: subscriptions.repo,
    requestsRepo: requests,
    // Every member has this request policy.
    userSettings: {
      get: async () => ({
        autoApprove: options.autoApprove ?? false,
        weeklyQuotas: { movie: quota, tv: quota, music: quota, book: quota },
      }),
    },
    siteSettings: createMemorySiteSettings(),
    musicProvider: { artist },
    musicLibraryRepo: { findAlbum: async (key: string) => (heldAlbums.has(key) ? { albumKey: key } : null) },
    bookLibraryRepo: { listFiles: async () => heldBooks },
    libraryRepo: { get: vi.fn(), save: vi.fn() },
    musicCollectionsRepo: { find: vi.fn() },
  } as unknown as Deps
  const follow = (record: Partial<SubscriptionRecord> & Pick<SubscriptionRecord, 'subject' | 'subjectKey'>) =>
    subscriptions.repo.follow({
      id: `follow-${subscriptions.follows.length + 1}`,
      userId: 'alice',
      mode: 'notify',
      scope: null,
      bookFormats: null,
      known: null,
      newCount: 0,
      display: { title: 'Radiohead', subtitle: null, imageUrl: null },
      nextCheckAt: FOLLOWED,
      checkedAt: null,
      createdAt: FOLLOWED,
      endedAt: null,
      ...record,
    })
  return { deps, subscriptions, requests, heldAlbums, heldBooks, albums, artist, follow }
}

afterEach(() => vi.useRealTimers())

beforeEach(() => {
  notify.mockClear()
  notifyRequest.mockClear()
  authorWorks.value = null
  series.seasons = []
})

describe('an artist follow [spec: music/artist-follow]', () => {
  it('that tells counts the albums out from the day of the follow and tells of them once [spec: notifications/new-works]', async () => {
    const f = setup()
    f.albums.value = [album('old', '2001-05-01')]
    await f.follow({ subject: 'artist', subjectKey: ARTIST })

    await checkSubscriptions(f.deps, FOLLOWED)
    expect(notify).not.toHaveBeenCalled()
    expect(f.subscriptions.follows[0]).toMatchObject({ known: [], nextCheckAt: FOLLOWED + SUBSCRIPTION_CHECK_MS })

    f.albums.value = [album('new', '2026-06-20'), album('ep', '2026-06-21'), album('old', '2001-05-01')]
    await checkSubscriptions(f.deps, FOLLOWED + SUBSCRIPTION_CHECK_MS)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(
      f.deps,
      {
        event: 'new-works',
        requesterId: 'alice',
        payload: { title: 'Radiohead', count: 2, works: ['Album new', 'Album ep'], followed: 'artist' },
      },
      FOLLOWED + SUBSCRIPTION_CHECK_MS,
    )
    expect(f.subscriptions.follows[0]?.newCount).toBe(2)
    expect(f.requests.rows).toEqual([])

    // The next check finds nothing new and tells nobody.
    await checkSubscriptions(f.deps, FOLLOWED + 2 * SUBSCRIPTION_CHECK_MS)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(f.subscriptions.follows[0]?.newCount).toBe(2)
  })

  it('that requests asks for each new album as the member, under approval, with the covers the album list gave [spec: music/followed-artist-quiet]', async () => {
    const f = setup()
    f.albums.value = [
      album('new', '2026-06-20'),
      album('held', '2026-06-22'),
      album('open', '2026-06-23'),
      album('old', '2001-05-01'),
    ]
    f.heldAlbums.add(album('held', '').mediaKey)
    await f.requests.create({
      id: 'bobs',
      requestedByUserId: 'bob',
      mediaKey: album('open', '').mediaKey,
      seasonNumber: null,
      display: { title: 'Album open', year: null, imageUrl: null },
      createdAt: FOLLOWED,
    })
    await f.follow({ subject: 'artist', subjectKey: ARTIST, mode: 'auto', scope: 'new' })

    await checkSubscriptions(f.deps, FOLLOWED + DAY)

    const made = f.requests.rows.filter((row) => row.requestedByUserId === 'alice')
    expect(made).toEqual([
      expect.objectContaining({
        mediaKey: album('new', '').mediaKey,
        status: 'pending',
        subscriptionId: 'follow-1',
        display: { title: 'Album new', year: '2026', imageUrl: 'https://covers.test/new.jpg' },
      }),
    ])
    // A pending request is the administrator's to approve, and nothing is marked on the member's list.
    expect(notifyRequest).toHaveBeenCalledWith(f.deps, 'request-pending', expect.objectContaining({ id: made[0]?.id }))
    expect(f.artist).toHaveBeenCalledTimes(1)
    expect(f.subscriptions.follows[0]?.known).toEqual(['new', 'held', 'open'].map((id) => album(id, '').mediaKey))
    expect(notify).not.toHaveBeenCalled()
  })

  it('with every album, requests the earlier ones as well, and resumes at a later check once the quota is spent', async () => {
    const f = setup({ quota: 1, autoApprove: true })
    f.albums.value = [album('b', '2010-01-01'), album('a', '2001-01-01')]
    await f.follow({ subject: 'artist', subjectKey: ARTIST, mode: 'auto', scope: 'all' })
    // Requests are stamped, and the quota counted, by the clock.
    vi.useFakeTimers({ toFake: ['Date'], now: FOLLOWED })

    await checkSubscriptions(f.deps, FOLLOWED)
    expect(f.requests.rows.map((row) => [row.mediaKey, row.status, row.nextSearchAt])).toEqual([
      [album('b', '').mediaKey, 'approved', FOLLOWED],
    ])
    expect(f.subscriptions.follows[0]).toMatchObject({
      known: [album('b', '').mediaKey],
      nextCheckAt: FOLLOWED + SUBSCRIPTION_CHECK_MS,
    })

    // A week on, the quota has room again.
    vi.setSystemTime(FOLLOWED + 8 * DAY)
    await checkSubscriptions(f.deps, FOLLOWED + 8 * DAY)
    vi.useRealTimers()
    expect(f.requests.rows.map((row) => row.mediaKey)).toEqual([album('b', '').mediaKey, album('a', '').mediaKey])
  })

  it('counts and requests only their own studio albums and EPs, never singles, live albums, compilations or appearances', async () => {
    const f = setup({ autoApprove: true })
    const released = '2026-06-20'
    f.albums.value = [
      album('studio', released),
      album('ep', released, { primaryType: 'EP' }),
      album('single', released, { primaryType: 'Single' }),
      album('live', released, { secondaryTypes: ['Live'] }),
      album('compilation', released, { secondaryTypes: ['Compilation'] }),
      album('remix', released, { primaryType: 'EP', secondaryTypes: ['Remix'] }),
      album('guest', released, { appearance: true }),
    ]
    await f.follow({ subject: 'artist', subjectKey: ARTIST })
    await f.follow({ subject: 'artist', subjectKey: ARTIST, userId: 'bob', mode: 'auto', scope: 'all' })

    await checkSubscriptions(f.deps, FOLLOWED + DAY)
    expect(notify).toHaveBeenCalledWith(
      f.deps,
      expect.objectContaining({ payload: expect.objectContaining({ count: 2, works: ['Album studio', 'Album ep'] }) }),
      FOLLOWED + DAY,
    )
    expect(f.requests.rows.map((row) => row.mediaKey)).toEqual([album('studio', '').mediaKey, album('ep', '').mediaKey])
  })

  it('adopts at its first check the open requests the member made since it began, and never asks again for a withdrawn one', async () => {
    const f = setup({ admins: ['alice'] })
    f.albums.value = [album('mine', '2026-06-10'), album('gone', '2026-06-11'), album('new', '2026-06-12')]
    const asked = await f.requests.create({
      id: 'mine',
      requestedByUserId: 'alice',
      mediaKey: album('mine', '').mediaKey,
      seasonNumber: null,
      display: { title: 'Album mine', year: null, imageUrl: null },
      createdAt: FOLLOWED + 1,
      status: 'approved',
    })
    const withdrawn = await f.requests.create({
      id: 'gone',
      requestedByUserId: 'alice',
      mediaKey: album('gone', '').mediaKey,
      seasonNumber: null,
      display: { title: 'Album gone', year: null, imageUrl: null },
      createdAt: FOLLOWED + 1,
    })
    if (withdrawn) Object.assign(withdrawn, { deleted: true })
    await f.follow({ subject: 'artist', subjectKey: ARTIST, mode: 'auto', scope: 'new' })

    await checkSubscriptions(f.deps, FOLLOWED + DAY)
    expect(asked?.subscriptionId).toBe('follow-1')
    // An administrator's request starts at once.
    expect(f.requests.rows.filter((row) => !row.deleted).map((row) => [row.mediaKey, row.status])).toEqual([
      [album('mine', '').mediaKey, 'approved'],
      [album('new', '').mediaKey, 'approved'],
    ])
  })
})

describe('an author follow [spec: books/author-follow]', () => {
  it('requests each new book whole, tells of it, and skips a book the library holds in any format', async () => {
    const f = setup({ autoApprove: true })
    authorWorks.value = [book('OL3W', 2026), book('OL1W', 1968)]
    await f.follow({
      subject: 'author',
      subjectKey: AUTHOR,
      mode: 'auto',
      scope: 'new',
      bookFormats: 'both',
      display: { title: 'Ursula K. Le Guin', subtitle: null, imageUrl: null },
    })

    // The first check only records the books of the follow's year already out.
    await checkSubscriptions(f.deps, FOLLOWED)
    expect(f.requests.rows).toEqual([])
    expect(f.subscriptions.follows[0]?.known).toEqual(['openlibrary:work:OL3W'])

    authorWorks.value = [book('OL5W', 2026), book('OL4W', 2026), ...authorWorks.value]
    f.heldBooks.push({ book: { bookKey: 'openlibrary:work:OL5W' }, format: 'audiobook' })
    await checkSubscriptions(f.deps, FOLLOWED + SUBSCRIPTION_CHECK_MS)
    expect(f.requests.rows.map((row) => [row.mediaKey, row.bookFormat, row.subscriptionId])).toEqual([
      ['openlibrary:work:OL4W', null, 'follow-1'],
    ])
    expect(notify).toHaveBeenCalledWith(
      f.deps,
      {
        event: 'new-book',
        requesterId: 'alice',
        payload: { title: 'Book OL4W', year: '2026', author: 'Ursula K. Le Guin' },
      },
      FOLLOWED + SUBSCRIPTION_CHECK_MS,
    )
  })

  it('with every book, requests the earlier works too, and waits without recording while the works cannot be read', async () => {
    const f = setup({ autoApprove: true })
    await f.follow({ subject: 'author', subjectKey: AUTHOR, mode: 'auto', scope: 'all', bookFormats: 'audiobook' })

    // Douban Book is off: nothing is read or known, and the follow is read again a day later.
    await checkSubscriptions(f.deps, FOLLOWED)
    expect(f.subscriptions.follows[0]).toMatchObject({
      known: null,
      checkedAt: null,
      nextCheckAt: FOLLOWED + SUBSCRIPTION_CHECK_MS,
    })

    authorWorks.value = [book('OL3W', 2026), book('OL1W', 1968)]
    await checkSubscriptions(f.deps, FOLLOWED + SUBSCRIPTION_CHECK_MS)
    expect(f.requests.rows.map((row) => [row.mediaKey, row.bookFormat])).toEqual([
      ['openlibrary:work:OL3W', null],
      ['openlibrary:work:OL1W', null],
    ])
    // Works already out are not news.
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('a series follow [spec: series/follow-new-seasons]', () => {
  it('requests a season that began airing after those it knew', async () => {
    const f = setup({ autoApprove: true })
    series.seasons = [season(0, '2021-01-01'), season(1, '2022-02-18'), season(2, '2025-01-17'), season(3, null)]
    await f.follow({ subject: 'series', subjectKey: SERIES, mode: 'auto', known: ['1', '2'] })

    await checkSubscriptions(f.deps, FOLLOWED)
    expect(f.requests.rows).toEqual([])

    series.seasons = [...series.seasons.slice(0, 3), season(3, '2026-06-02')]
    await checkSubscriptions(f.deps, FOLLOWED + SUBSCRIPTION_CHECK_MS)
    expect(f.requests.rows.map((row) => [row.mediaKey, row.seasonNumber, row.subscriptionId])).toEqual([
      [SERIES, 3, 'follow-1'],
    ])
    expect(f.subscriptions.follows[0]?.known).toEqual(['1', '2', '3'])
  })

  it('that tells counts the new season and tells of it once [spec: notifications/new-works]', async () => {
    const f = setup()
    series.seasons = [season(1, '2022-02-18'), season(2, '2026-06-02')]
    await f.follow({
      subject: 'series',
      subjectKey: SERIES,
      known: ['1'],
      display: { title: 'Severance', subtitle: null, imageUrl: null },
    })
    await checkSubscriptions(f.deps, FOLLOWED + DAY)
    expect(notify).toHaveBeenCalledWith(
      f.deps,
      {
        event: 'new-works',
        requesterId: 'alice',
        payload: { title: 'Severance', seasonNumber: 2, followed: 'series' },
      },
      FOLLOWED + DAY,
    )
    expect(f.subscriptions.follows[0]?.newCount).toBe(1)
    expect(f.requests.rows).toEqual([])
  })
})

describe('the check', () => {
  it('stops while AirMeta is busy, and reads a subject that failed again an hour later', async () => {
    const f = setup()
    await f.follow({ subject: 'artist', subjectKey: ARTIST })
    f.artist.mockRejectedValueOnce(new MetadataBusyError(60))
    await expect(checkSubscriptions(f.deps, FOLLOWED)).rejects.toBeInstanceOf(MetadataBusyError)

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    f.artist.mockRejectedValueOnce(new Error('MusicBrainz is down'))
    await checkSubscriptions(f.deps, FOLLOWED)
    expect(f.subscriptions.follows[0]).toMatchObject({ known: null, nextCheckAt: FOLLOWED + 60 * 60 * 1000 })
    warn.mockRestore()

    // A follow not yet due is not read.
    f.artist.mockClear()
    await checkSubscriptions(f.deps, FOLLOWED + 1)
    expect(f.artist).not.toHaveBeenCalled()
  })
})
