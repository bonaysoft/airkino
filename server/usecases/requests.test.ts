import { bookWork } from '@server/test-support/composed-books'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import type { NewRequestRecord, RequestRecord, RequestsRepo } from './ports'
import { BookProviderError } from './ports'
import {
  approveRequest,
  assertRequestFulfillable,
  attachRequestDownload,
  cancelRequest,
  createRequest,
  getOwnRequestPolicy,
  getRequest,
  listRequests,
  RequestAlreadyOpenError,
  RequestForbiddenError,
  RequestItemInvalidError,
  RequestQuotaExceededError,
  RequestSeasonMismatchError,
  RequestStateConflictError,
  rejectRequest,
  requestKind,
  requestStage,
  setRequestFollow,
  settleRequestForDownload,
  withdrawRequest,
} from './requests'
import { ResourceNotFoundError } from './resource-errors'
import { memoryTitleSummaries } from './testing/title-summaries'

const alice = { userId: 'alice', isAdmin: false }
const bob = { userId: 'bob', isAdmin: false }
const admin = { userId: 'admin', isAdmin: true }

function createInMemoryRequestsRepo(): RequestsRepo & { rows: Map<string, RequestRecord & { deleted: boolean }> } {
  const rows = new Map<string, RequestRecord & { deleted: boolean }>()
  const live = (id: string) => {
    const row = rows.get(id)
    return row && !row.deleted ? row : null
  }
  const strip = (row: RequestRecord & { deleted: boolean }): RequestRecord => {
    const { deleted: _deleted, ...record } = row
    return record
  }
  return {
    rows,
    async create(input: NewRequestRecord) {
      const open = [...rows.values()].some(
        (row) =>
          !row.deleted &&
          // One open request per work (ADR 0022); an artist or author follow is still per member.
          (input.followScope ? row.requestedByUserId === input.requestedByUserId : !row.followScope) &&
          row.mediaKey === input.mediaKey &&
          row.seasonNumber === input.seasonNumber &&
          row.bookFormat === (input.bookFormat ?? null) &&
          (row.status === 'pending' || row.status === 'approved'),
      )
      if (open) return null
      const record: RequestRecord & { deleted: boolean } = {
        ...input,
        bookFormat: input.bookFormat ?? null,
        followScope: input.followScope ?? null,
        followFormat: input.followFormat ?? null,
        followKnown: null,
        requesterName: input.requestedByUserId,
        status: input.status ?? 'pending',
        rejectionReason: null,
        downloadId: null,
        download: null,
        downloadOwnerId: null,
        fulfilmentDetail: null,
        follow: input.follow ?? false,
        fulfilment: null,
        fulfilmentMessage: null,
        lastSearchedAt: null,
        nextSearchAt: null,
        nextAirDate: null,
        release: null,
        updatedAt: input.createdAt,
        deleted: false,
      }
      rows.set(input.id, record)
      return strip(record)
    },
    async get(id) {
      const row = live(id)
      return row ? strip(row) : null
    },
    async list(input) {
      const items = [...rows.values()]
        .filter(
          (row) =>
            !row.deleted &&
            (!input.requestedByUserId || row.requestedByUserId === input.requestedByUserId) &&
            (!input.status || row.status === input.status),
        )
        .map(strip)
      return { items, total: items.length }
    },
    async transition(id, from, patch, now) {
      const row = live(id)
      if (!row || row.status !== from) return null
      Object.assign(row, patch, { updatedAt: now })
      return strip(row)
    },
    async attachDownload(id, downloadId, now) {
      const row = live(id)
      if (row?.status !== 'approved') return false
      Object.assign(row, { downloadId, updatedAt: now })
      return true
    },
    async setFulfilment(id, patch, now) {
      const row = live(id)
      if (row) Object.assign(row, patch, { updatedAt: now })
    },
    async setFollow(id, follow, now) {
      const row = live(id)
      if (!row) return null
      Object.assign(row, { follow, updatedAt: now })
      return strip(row)
    },
    async setFollowKnown(id, mediaKeys, now) {
      const row = live(id)
      if (row) Object.assign(row, { followKnown: [...mediaKeys], updatedAt: now })
    },
    async listDue(now) {
      return [...rows.values()]
        .filter((row) => !row.deleted && row.nextSearchAt !== null && row.nextSearchAt <= now)
        .map(strip)
    },
    async countFulfilledByIndexerSince() {
      return {}
    },
    async completeForDownload(downloadId, now) {
      const completed: string[] = []
      for (const row of rows.values()) {
        if (!row.deleted && row.downloadId === downloadId && row.status === 'approved' && row.seasonNumber === null) {
          Object.assign(row, { status: 'completed', updatedAt: now })
          completed.push(row.id)
        }
      }
      return completed
    },
    async moveDownload(fromDownloadId, toDownloadId, now) {
      for (const row of rows.values()) {
        if (!row.deleted && row.downloadId === fromDownloadId && row.status === 'approved') {
          Object.assign(row, { downloadId: toDownloadId, updatedAt: now })
        }
      }
    },
    async listMadeSince(requestedByUserId, since) {
      return [...rows.values()]
        .filter(
          (row) =>
            !row.deleted &&
            row.requestedByUserId === requestedByUserId &&
            row.createdAt >= since &&
            row.status !== 'rejected',
        )
        .map((row) => ({ mediaKey: row.mediaKey, createdAt: row.createdAt }))
    },
    async countMadeSinceByUser(since) {
      const counts = new Map<string, number>()
      for (const row of rows.values()) {
        if (!row.deleted && row.createdAt >= since) {
          counts.set(row.requestedByUserId, (counts.get(row.requestedByUserId) ?? 0) + 1)
        }
      }
      return counts
    },
    async listForRequester(requestedByUserId, mediaKeys) {
      return [...rows.values()]
        .filter(
          (row) => !row.deleted && row.requestedByUserId === requestedByUserId && mediaKeys.includes(row.mediaKey),
        )
        .map(strip)
    },
    async listForItems(viewerUserId, mediaKeys) {
      return [...rows.values()]
        .filter(
          (row) =>
            !row.deleted &&
            !row.followScope &&
            mediaKeys.includes(row.mediaKey) &&
            (row.status === 'pending' || row.status === 'approved' || row.requestedByUserId === viewerUserId),
        )
        .map(strip)
    },
    async listByDownloads(downloadIds) {
      return [...rows.values()]
        .filter((row) => !row.deleted && row.downloadId !== null && downloadIds.includes(row.downloadId))
        .map(strip)
    },
    async withdraw(id, requestedByUserId, now, statuses = ['pending']) {
      const row = live(id)
      if (!row || row.requestedByUserId !== requestedByUserId || !statuses.includes(row.status)) return false
      Object.assign(row, { deleted: true, updatedAt: now })
      return true
    },
  }
}

function createDeps() {
  const requestsRepo = createInMemoryRequestsRepo()
  const mediaProvider = {
    summary: vi.fn(async (_source: unknown, kind: 'movie' | 'tv', id: number) => ({
      id,
      kind,
      title: kind === 'movie' ? 'Dune' : 'The Gilded Age',
      releaseYear: kind === 'movie' ? '2021' : '2022',
      posterUrl: 'https://img.test/poster.jpg',
    })),
    season: vi.fn(async (_source: unknown, _id: number, seasonNumber: number) => ({
      seasonNumber,
      airDate: '2025-06-22',
      posterUrl: seasonNumber === 3 ? 'https://img.test/season-3.jpg' : null,
    })),
  }
  const composedBooks = {
    read: vi.fn(async (kind: string, path: string) =>
      kind === 'author'
        ? {
            id: path.split('/').at(-1),
            name: 'Ursula K. Le Guin',
            alternateNames: [],
            photoUrl: 'https://img.test/le-guin.jpg',
            birthYear: 1929,
            deathYear: 2018,
            biography: null,
          }
        : bookWork({ title: 'Dune Messiah', firstPublishYear: 1969, coverUrl: 'https://img.test/book.jpg' }),
    ),
  }
  const musicProvider = {
    artist: vi.fn(async (mediaKey: string) => ({ mediaKey, name: 'Radiohead', albums: [] })),
    recording: vi.fn(async (mediaKey: string) => ({
      mediaKey,
      title: 'Paranoid Android',
      artists: [{ id: null, name: 'Radiohead', joinPhrase: '' }],
      durationMs: 383_000,
      isrcs: [],
      albumEditions: [],
    })),
    details: vi.fn(async (mediaKey: string) => ({
      mediaKey,
      title: 'OK Computer',
      releaseYear: '1997',
      coverArt: { frontThumbnailUrl: null, frontUrl: 'https://img.test/album.jpg' },
    })),
  }
  const deps = {
    requestsRepo,
    titleSummariesRepo: memoryTitleSummaries(),
    mediaProvider,
    composedBooks,
    musicProvider,
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://tmdb.managed.test', providers: async () => ['tmdb'] },
  } as unknown as Deps
  return { deps, requestsRepo, mediaProvider, composedBooks, musicProvider }
}

describe('requests', () => {
  it("refuses a member's request beyond their weekly quota for its kind [spec: users/weekly-quota]", async () => {
    const { deps } = createDeps()
    const quotas = { movie: 1, tv: null, music: null, book: 0 }
    deps.requestPoliciesRepo = {
      get: vi.fn(async (userId: string) => ({
        autoApprove: userId === 'bob',
        weeklyQuotas: userId === 'alice' ? quotas : { movie: null, tv: null, music: null, book: null },
      })),
    } as never
    const first = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })
    const refused = createRequest(deps, alice, { mediaKey: 'tmdb:movie:2' })
    await expect(refused).rejects.toBeInstanceOf(RequestQuotaExceededError)
    await expect(refused).rejects.toMatchObject({
      kind: 'movie',
      limit: 1,
      retryAt: first.createdAt + 7 * 24 * 60 * 60 * 1000,
      message: expect.stringContaining('1 movie request for this week'),
    })
    await expect(createRequest(deps, alice, { mediaKey: 'openlibrary:work:OL1W' })).rejects.toMatchObject({
      kind: 'book',
      limit: 0,
      retryAt: null,
    })
    // A season is another kind, and a withdrawn request no longer counts.
    await expect(createRequest(deps, alice, { mediaKey: 'tmdb:tv:1', seasonNumber: 1 })).resolves.toBeTruthy()
    await withdrawRequest(deps, alice, first.id)
    await expect(createRequest(deps, alice, { mediaKey: 'tmdb:movie:2' })).resolves.toMatchObject({ status: 'pending' })
    // Others' quotas are their own; administrators have none.
    await expect(createRequest(deps, bob, { mediaKey: 'tmdb:movie:3' })).resolves.toMatchObject({ status: 'approved' })
    await expect(createRequest(deps, admin, { mediaKey: 'tmdb:movie:4' })).resolves.toMatchObject({
      status: 'approved',
    })
  })

  it('tells a member their own weekly quota: what is left and when the next frees up [spec: users/weekly-quota]', async () => {
    const { deps } = createDeps()
    deps.requestPoliciesRepo = {
      get: vi.fn(async () => ({ autoApprove: true, weeklyQuotas: { movie: 2, tv: 1, music: null, book: 0 } })),
    } as never
    await expect(getOwnRequestPolicy(deps, alice, Date.now())).resolves.toEqual({
      autoApprove: true,
      weeklyQuotas: {
        movie: { limit: 2, remaining: 2, retryAt: null },
        tv: { limit: 1, remaining: 1, retryAt: null },
        book: { limit: 0, remaining: 0, retryAt: null },
      },
    })
    const film = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })
    const season = await createRequest(deps, alice, { mediaKey: 'tmdb:tv:1', seasonNumber: 1 })
    const own = await getOwnRequestPolicy(deps, alice, Date.now())
    expect(own.weeklyQuotas.movie).toEqual({ limit: 2, remaining: 1, retryAt: null })
    expect(own.weeklyQuotas.tv).toEqual({
      limit: 1,
      remaining: 0,
      retryAt: new Date(season.createdAt + 7 * 24 * 60 * 60 * 1000).toISOString(),
    })
    expect(film.status).toBe('approved')
    // Administrators have no quota; without a policy store nothing is approved automatically.
    await expect(getOwnRequestPolicy(deps, admin, Date.now())).resolves.toEqual({ autoApprove: true, weeklyQuotas: {} })
    deps.requestPoliciesRepo = undefined
    await expect(getOwnRequestPolicy(deps, alice, Date.now())).resolves.toEqual({
      autoApprove: false,
      weeklyQuotas: {},
    })
  })

  it('a user requests a film and sees it as pending; a second open request for it is refused [spec: requests/one-per-work]', async () => {
    const { deps } = createDeps()
    const created = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:438631' }, 'en-US')
    expect(created).toMatchObject({
      requestedByUserId: 'alice',
      status: 'pending',
      seasonNumber: null,
      display: { title: 'Dune', year: '2021', imageUrl: 'https://img.test/poster.jpg' },
    })

    const mine = await listRequests(deps, alice, { page: 1, pageSize: 20 })
    expect(mine.items.map((item) => [item.id, item.status])).toEqual([[created.id, 'pending']])

    await expect(createRequest(deps, alice, { mediaKey: 'tmdb:movie:438631' })).rejects.toBeInstanceOf(
      RequestAlreadyOpenError,
    )
    // The request is the library's: another member cannot open a second one (ADR 0022)...
    await expect(createRequest(deps, bob, { mediaKey: 'tmdb:movie:438631' })).rejects.toBeInstanceOf(
      RequestAlreadyOpenError,
    )
    // ...until it closes.
    await withdrawRequest(deps, alice, created.id)
    await expect(createRequest(deps, bob, { mediaKey: 'tmdb:movie:438631' })).resolves.toMatchObject({
      requestedByUserId: 'bob',
      status: 'pending',
    })
  })

  it('keeps an artist follow per member while a work has one request', async () => {
    const { deps } = createDeps()
    const artist = 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711'
    await createRequest(deps, alice, { mediaKey: artist })
    await expect(createRequest(deps, bob, { mediaKey: artist })).resolves.toMatchObject({ requestedByUserId: 'bob' })
  })

  it('requests a series one season at a time with the season poster', async () => {
    const { deps } = createDeps()
    const season = await createRequest(deps, alice, { mediaKey: 'tmdb:tv:81723', seasonNumber: 3 })
    expect(season.display).toEqual({
      title: 'The Gilded Age',
      year: '2025',
      imageUrl: 'https://img.test/season-3.jpg',
    })
    const other = await createRequest(deps, alice, { mediaKey: 'tmdb:tv:81723', seasonNumber: 2 })
    expect(other.display.imageUrl).toBe('https://img.test/poster.jpg')

    await expect(createRequest(deps, alice, { mediaKey: 'tmdb:tv:81723' })).rejects.toBeInstanceOf(
      RequestItemInvalidError,
    )
    await expect(createRequest(deps, alice, { mediaKey: 'tmdb:movie:1', seasonNumber: 1 })).rejects.toBeInstanceOf(
      RequestItemInvalidError,
    )
    await expect(createRequest(deps, alice, { mediaKey: 'spotify:track:1' })).rejects.toBeInstanceOf(
      RequestItemInvalidError,
    )
  })

  it('describes books and albums from their catalogs', async () => {
    const { deps } = createDeps()
    const book = await createRequest(deps, alice, { mediaKey: 'openlibrary:work:OL893415W' })
    expect(book.display).toEqual({ title: 'Dune Messiah', year: '1969', imageUrl: 'https://img.test/book.jpg' })
    const album = await createRequest(deps, alice, {
      mediaKey: 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433',
    })
    expect(album.display).toEqual({ title: 'OK Computer', year: '1997', imageUrl: 'https://img.test/album.jpg' })
    expect(requestKind(album.mediaKey)).toBe('music')
  })

  it('requests a song, and follows an artist for new albums unless every album is asked for [spec: music/artist-follow]', async () => {
    const { deps } = createDeps()
    const song = await createRequest(deps, alice, {
      mediaKey: 'musicbrainz:recording:11111111-1111-4111-8111-111111111111',
    })
    expect(song).toMatchObject({ follow: false, followScope: null, display: { title: 'Paranoid Android · Radiohead' } })
    expect(requestKind(song.mediaKey)).toBe('music')

    const artist = await createRequest(deps, alice, {
      mediaKey: 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711',
    })
    expect(artist).toMatchObject({ follow: true, followScope: 'new', display: { title: 'Radiohead' } })
    // Stopping the follow withdraws the artist request.
    expect(await setRequestFollow(deps, alice, artist.id, false)).toMatchObject({ follow: false })
    await expect(getRequest(deps, alice, artist.id)).rejects.toThrow()
    await expect(
      createRequest(deps, bob, {
        mediaKey: 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711',
        followScope: 'all',
      }),
    ).resolves.toMatchObject({ followScope: 'all' })
    await expect(
      createRequest(deps, alice, {
        mediaKey: 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433',
        followScope: 'all',
      }),
    ).rejects.toThrow('Only an artist or an author takes a follow scope.')
  })

  it('follows an author as a book request, for new books as ebooks unless asked otherwise [spec: books/author-follow]', async () => {
    const { deps } = createDeps()
    const shown = { title: 'Ursula K. Le Guin', year: null, imageUrl: null }
    // The author is shown by their name and photo.
    const author = await createRequest(deps, alice, { mediaKey: 'openlibrary:author:OL31353A' }, 'en')
    expect(requestKind(author.mediaKey)).toBe('book')
    expect(author).toMatchObject({
      follow: true,
      followScope: 'new',
      followFormat: 'ebook',
      bookFormat: null,
      display: { title: 'Ursula K. Le Guin', year: null, imageUrl: 'https://img.test/le-guin.jpg' },
    })
    await expect(
      createRequest(
        deps,
        bob,
        { mediaKey: 'doubanbook:author:4561353', followScope: 'all', followFormat: 'both' },
        'zh',
        shown,
      ),
    ).resolves.toMatchObject({ followScope: 'all', followFormat: 'both' })
    // A format of a book is not a follow's format, and only an author takes one.
    await expect(
      createRequest(deps, bob, { mediaKey: 'openlibrary:author:OL1A', bookFormat: 'audiobook' }, 'en', shown),
    ).rejects.toThrow('Only a book takes a format.')
    await expect(
      createRequest(deps, bob, { mediaKey: 'openlibrary:work:OL27448W', followFormat: 'both' }, 'en', shown),
    ).rejects.toThrow('Only an author takes a follow format.')
    // Stopping the follow withdraws the author request.
    expect(await setRequestFollow(deps, alice, author.id, true)).toMatchObject({ follow: true })
    vi.spyOn(deps.requestsRepo, 'withdraw').mockResolvedValueOnce(false)
    await expect(setRequestFollow(deps, alice, author.id, false)).rejects.toThrow('They are no longer followed.')
    expect(await setRequestFollow(deps, alice, author.id, false)).toMatchObject({ follow: false })
    await expect(getRequest(deps, alice, author.id)).rejects.toThrow()
  })

  it('shows a song as its caller knows it without asking MusicBrainz again [spec: music/playlist-auto-download-matched]', async () => {
    const { deps, musicProvider } = createDeps()
    musicProvider.recording.mockClear()
    const song = await createRequest(
      deps,
      alice,
      { mediaKey: 'musicbrainz:recording:22222222-2222-4222-8222-222222222222' },
      undefined,
      { title: 'No Surprises · Radiohead', year: null, imageUrl: null },
    )
    expect(song.display).toEqual({ title: 'No Surprises · Radiohead', year: null, imageUrl: null })
    expect(musicProvider.recording).not.toHaveBeenCalled()
  })

  it('lets a missing catalog item fail the request', async () => {
    const { deps, composedBooks } = createDeps()
    composedBooks.read.mockRejectedValueOnce(new BookProviderError('Not found', 404))
    await expect(createRequest(deps, alice, { mediaKey: 'openlibrary:work:OL1W' })).rejects.toBeInstanceOf(
      BookProviderError,
    )
  })

  it('users see only their own requests and administrators see every request [spec: requests/visibility]', async () => {
    const { deps } = createDeps()
    const fromAlice = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })
    const fromBob = await createRequest(deps, bob, { mediaKey: 'tmdb:movie:2' })

    expect((await listRequests(deps, alice, { page: 1, pageSize: 20 })).items.map((item) => item.id)).toEqual([
      fromAlice.id,
    ])
    await expect(listRequests(deps, alice, { requestedByUserId: 'bob', page: 1, pageSize: 20 })).rejects.toBeInstanceOf(
      RequestForbiddenError,
    )
    expect((await listRequests(deps, alice, { requestedByUserId: 'alice', page: 1, pageSize: 20 })).items).toHaveLength(
      1,
    )
    expect((await listRequests(deps, admin, { page: 1, pageSize: 20 })).items.map((item) => item.id)).toEqual([
      fromAlice.id,
      fromBob.id,
    ])
    expect(
      (await listRequests(deps, admin, { requestedByUserId: 'bob', page: 1, pageSize: 20 })).items.map(
        (item) => item.id,
      ),
    ).toEqual([fromBob.id])

    await expect(getRequest(deps, alice, fromBob.id)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(getRequest(deps, admin, fromBob.id)).resolves.toMatchObject({ id: fromBob.id })
  })

  it('administrators approve or reject pending requests with a reason [spec: requests/approve-reject]', async () => {
    const { deps } = createDeps()
    const first = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })
    const second = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:2' })

    await expect(approveRequest(deps, alice, first.id)).rejects.toBeInstanceOf(RequestForbiddenError)
    expect((await approveRequest(deps, admin, first.id)).status).toBe('approved')
    // Approving again is a no-op; rejecting an approved request is not allowed.
    expect((await approveRequest(deps, admin, first.id)).status).toBe('approved')
    await expect(rejectRequest(deps, admin, first.id, null)).rejects.toBeInstanceOf(RequestStateConflictError)

    const rejected = await rejectRequest(deps, admin, second.id, 'Quality too low')
    expect(rejected).toMatchObject({ status: 'rejected', rejectionReason: 'Quality too low' })
    expect((await getRequest(deps, alice, second.id)).rejectionReason).toBe('Quality too low')
    expect((await listRequests(deps, admin, { status: 'pending', page: 1, pageSize: 1 })).total).toBe(0)

    await expect(approveRequest(deps, admin, crypto.randomUUID())).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('cancels a downloading request: its download stops and the request is withdrawn', async () => {
    const { deps, requestsRepo } = createDeps()
    const asked = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })
    const cancel = vi.fn(async () => undefined)
    // Not downloading yet: nothing to cancel.
    await expect(cancelRequest(deps, alice, asked.id, cancel)).rejects.toBeInstanceOf(RequestStateConflictError)
    await approveRequest(deps, admin, asked.id)
    Object.assign(requestsRepo.rows.get(asked.id) as object, {
      downloadId: 'download-1',
      downloadOwnerId: 'admin',
      download: { id: 'download-1', status: 'running', downloadedBytes: 1, totalBytes: 10 },
    })
    await expect(cancelRequest(deps, bob, asked.id, cancel)).rejects.toBeInstanceOf(ResourceNotFoundError)
    // An administrator's download is stopped for the requester as well.
    await cancelRequest(deps, alice, asked.id, cancel)
    expect(cancel).toHaveBeenCalledWith('admin', 'download-1')
    expect(requestsRepo.rows.get(asked.id)?.deleted).toBe(true)

    // A download that already ended is not cancelled again, and a lost race is a conflict.
    const again = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:2' })
    await approveRequest(deps, admin, again.id)
    Object.assign(requestsRepo.rows.get(again.id) as object, {
      downloadId: 'download-2',
      downloadOwnerId: 'alice',
      download: { id: 'download-2', status: 'failed', downloadedBytes: 0, totalBytes: null },
    })
    vi.spyOn(requestsRepo, 'withdraw').mockResolvedValueOnce(false)
    await expect(cancelRequest(deps, admin, again.id, cancel)).rejects.toBeInstanceOf(RequestStateConflictError)
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('follows a season only for its requester, and schedules a search when following starts', async () => {
    const { deps, requestsRepo } = createDeps()
    const season = await createRequest(deps, alice, { mediaKey: 'tmdb:tv:1', seasonNumber: 3, follow: true })
    expect(season.follow).toBe(true)
    await expect(createRequest(deps, alice, { mediaKey: 'tmdb:movie:1', follow: true })).rejects.toBeInstanceOf(
      RequestItemInvalidError,
    )
    await expect(setRequestFollow(deps, bob, season.id, false)).rejects.toBeInstanceOf(ResourceNotFoundError)
    const stopped = await setRequestFollow(deps, alice, season.id, false)
    expect(stopped.follow).toBe(false)
    // Pending: following again waits for approval before searching.
    expect((await setRequestFollow(deps, alice, season.id, true)).nextSearchAt).toBeNull()
    await approveRequest(deps, admin, season.id)
    expect((await setRequestFollow(deps, admin, season.id, true)).nextSearchAt).toEqual(expect.any(Number))

    const film = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:3' })
    await expect(setRequestFollow(deps, alice, film.id, true)).rejects.toBeInstanceOf(RequestItemInvalidError)
    await expect(setRequestFollow(deps, admin, 'missing', true)).rejects.toBeInstanceOf(ResourceNotFoundError)
    const other = await createRequest(deps, bob, { mediaKey: 'tmdb:tv:2', seasonNumber: 1 })
    await expect(setRequestFollow(deps, { userId: 'carol', isAdmin: false }, other.id, true)).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
    await rejectRequest(deps, admin, other.id, null)
    await expect(setRequestFollow(deps, bob, other.id, true)).rejects.toBeInstanceOf(RequestStateConflictError)
    vi.spyOn(requestsRepo, 'setFollow').mockResolvedValueOnce(null)
    await expect(setRequestFollow(deps, alice, season.id, true)).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('says where a request stands in one value', async () => {
    const { deps, requestsRepo } = createDeps()
    const asked = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })
    const row = () => requestsRepo.rows.get(asked.id) as Parameters<typeof requestStage>[0]
    expect(requestStage(row())).toBe('pending')
    await approveRequest(deps, admin, asked.id)
    expect(requestStage(row())).toBe('searching')
    Object.assign(row(), { fulfilment: 'waiting' })
    expect(requestStage(row())).toBe('waiting')
    Object.assign(row(), { download: { id: 'd', status: 'running', downloadedBytes: 0, totalBytes: null } })
    expect(requestStage(row())).toBe('downloading')
    Object.assign(row(), { download: { id: 'd', status: 'failed', downloadedBytes: 0, totalBytes: null } })
    expect(requestStage(row())).toBe('failed')
    Object.assign(row(), { status: 'completed' })
    expect(requestStage(row())).toBe('completed')
    Object.assign(row(), { status: 'rejected' })
    expect(requestStage(row())).toBe('rejected')
  })

  it('surfaces a decision that lost a race as a conflict', async () => {
    const { deps, requestsRepo } = createDeps()
    const created = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })
    vi.spyOn(requestsRepo, 'transition').mockResolvedValueOnce(null)
    await expect(approveRequest(deps, admin, created.id)).rejects.toBeInstanceOf(RequestStateConflictError)
  })

  it('only the requester withdraws a request that is not downloading', async () => {
    const { deps, requestsRepo } = createDeps()
    const pending = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })
    await expect(withdrawRequest(deps, bob, pending.id)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(withdrawRequest(deps, admin, pending.id)).rejects.toBeInstanceOf(RequestForbiddenError)
    await withdrawRequest(deps, alice, pending.id)
    expect((await listRequests(deps, alice, { page: 1, pageSize: 20 })).total).toBe(0)
    // Withdrawn, the item can be requested again.
    const again = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })

    await approveRequest(deps, admin, again.id)
    // Approved but downloading: it is cancelled, not withdrawn.
    Object.assign(requestsRepo.rows.get(again.id) as object, {
      downloadId: 'download-1',
      download: { id: 'download-1', status: 'running', downloadedBytes: 1, totalBytes: 10 },
    })
    await expect(withdrawRequest(deps, alice, again.id)).rejects.toBeInstanceOf(RequestStateConflictError)
    // Approved and still waiting for a release: the requester can withdraw it.
    Object.assign(requestsRepo.rows.get(again.id) as object, { downloadId: null, download: null })
    await withdrawRequest(deps, alice, again.id)

    const raced = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:2' })
    vi.spyOn(requestsRepo, 'withdraw').mockResolvedValueOnce(false)
    await expect(withdrawRequest(deps, alice, raced.id)).rejects.toBeInstanceOf(RequestStateConflictError)
  })

  it('a request completes when the download that fulfils it completes [spec: requests/fulfil]', async () => {
    const { deps } = createDeps()
    const request = await createRequest(deps, alice, { mediaKey: 'tmdb:movie:1' })

    await expect(
      assertRequestFulfillable(deps, admin, request.id, { mediaKey: 'tmdb:movie:1', title: 'Film.2024.1080p' }),
    ).rejects.toBeInstanceOf(RequestStateConflictError)
    await expect(attachRequestDownload(deps, request.id, 'download-1')).rejects.toBeInstanceOf(
      RequestStateConflictError,
    )
    await approveRequest(deps, admin, request.id)
    await expect(
      assertRequestFulfillable(deps, alice, request.id, { mediaKey: 'tmdb:movie:1', title: 'Film.2024.1080p' }),
    ).rejects.toBeInstanceOf(RequestForbiddenError)
    await expect(
      assertRequestFulfillable(deps, admin, request.id, { mediaKey: 'tmdb:movie:2', title: 'Film.2024.1080p' }),
    ).rejects.toBeInstanceOf(RequestStateConflictError)
    await expect(
      assertRequestFulfillable(deps, admin, crypto.randomUUID(), {
        mediaKey: 'tmdb:movie:1',
        title: 'Film.2024.1080p',
      }),
    ).rejects.toBeInstanceOf(ResourceNotFoundError)
    await assertRequestFulfillable(deps, admin, request.id, { mediaKey: 'tmdb:movie:1', title: 'Film.2024.1080p' })
    await attachRequestDownload(deps, request.id, 'download-1')

    await settleRequestForDownload(deps, { id: 'download-1', status: 'running', idempotencyKey: 'k' })
    await settleRequestForDownload(deps, null)
    expect((await getRequest(deps, alice, request.id)).status).toBe('approved')

    await settleRequestForDownload(deps, { id: 'download-1', status: 'completed', idempotencyKey: 'k' })
    expect((await getRequest(deps, alice, request.id)).status).toBe('completed')
  })

  it('a season stays open when its download completes, and is checked again at once [spec: requests/season-airs]', async () => {
    const { deps } = createDeps()
    const request = await createRequest(deps, admin, { mediaKey: 'tmdb:tv:81723', seasonNumber: 3 })
    await attachRequestDownload(deps, request.id, 'download-1')
    await settleRequestForDownload(deps, { id: 'download-1', status: 'completed', idempotencyKey: 'k' })
    const after = await getRequest(deps, admin, request.id)
    expect(after.status).toBe('approved')
    expect(after.nextSearchAt).toBeLessThanOrEqual(Date.now())
  })

  it('a season request is fulfilled only by a release for that season [spec: requests/fulfil]', async () => {
    const { deps } = createDeps()
    const request = await createRequest(deps, alice, { mediaKey: 'tmdb:tv:81723', seasonNumber: 2 })
    await approveRequest(deps, admin, request.id)
    const release = (title: string) => ({ mediaKey: 'tmdb:tv:81723', title })

    for (const title of ['Fake.Series.1399.S01.1080p', 'Fake Series Complete 1080p', 'Fake.Series.S03E02.720p']) {
      await expect(assertRequestFulfillable(deps, admin, request.id, release(title))).rejects.toBeInstanceOf(
        RequestSeasonMismatchError,
      )
    }
    for (const title of ['Fake.Series.S02.1080p', 'Fake.Series.S01-S04.Complete', 'Fake Series Season 2 WEB']) {
      await assertRequestFulfillable(deps, admin, request.id, release(title))
    }
  })
})
