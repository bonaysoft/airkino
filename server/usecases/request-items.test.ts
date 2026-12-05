import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { saveLibraryState } from './library'
import { saveReadMusicAlbum, setFavoriteSong } from './music-library'
import type { RequestRecord } from './ports'
import { requestItem } from './request-items'
import { createRequest } from './requests'

vi.mock('./requests', async (actual) => ({
  ...(await actual<typeof import('./requests')>()),
  createRequest: vi.fn(async (_deps: Deps, actor: { userId: string }, input: { mediaKey: string }) => ({
    id: 'request',
    requestedByUserId: actor.userId,
    mediaKey: input.mediaKey,
  })),
}))
vi.mock('./library', () => ({ saveLibraryState: vi.fn(async () => ({})) }))
vi.mock('./music-library', () => ({
  saveReadMusicAlbum: vi.fn(async () => ({})),
  setFavoriteSong: vi.fn(async () => ({})),
}))

const member = { userId: 'member', isAdmin: false }
const mbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const albumKey = `musicbrainz:release-group:${mbid}`
const songKey = `musicbrainz:recording:${mbid}`
const album = {
  title: 'OK Computer',
  releaseYear: '1997',
  coverArt: { frontThumbnailUrl: 'https://img.test/thumb.jpg', frontUrl: null },
  degraded: false,
}
const song = {
  mediaKey: songKey,
  title: 'Paranoid Android',
  artists: [{ id: null, name: 'Radiohead', joinPhrase: '' }],
  durationMs: 383_000,
  isrcs: [],
  albumEditions: [],
  album: null,
}

function fakeDeps(marked: { library?: string[]; albums?: string[]; songs?: string[] } = {}) {
  return {
    libraryRepo: {
      get: vi.fn(async (_userId: string, key: string) =>
        marked.library?.includes(key) ? { mediaKey: key, savedAt: '2025-01-01T00:00:00.000Z' } : null,
      ),
    },
    musicCollectionsRepo: {
      find: vi.fn(async (_userId: string, provider: string, externalId: string) => {
        if (provider === 'musicbrainz')
          return marked.albums?.includes(externalId) ? { id: externalId, libraryAddedAt: '2025' } : null
        return marked.songs ? { id: 'favorites', libraryAddedAt: '2025' } : null
      }),
      getDetails: vi.fn(async () => ({ tracks: (marked.songs ?? []).map((mediaKey) => ({ mediaKey })) })),
    },
    musicDetail: { album: vi.fn(async () => album), recording: vi.fn(async () => song) },
  } as unknown as Deps
}

describe('requesting a work from its page', () => {
  beforeEach(() => vi.clearAllMocks())

  it("marks a film, a season's series and a book wanted on the requester's list [spec: requests/marks-list]", async () => {
    const deps = fakeDeps()
    await requestItem(deps, member, { mediaKey: 'tmdb:movie:550' })
    await requestItem(deps, member, { mediaKey: 'tmdb:tv:1399', seasonNumber: 1 })
    await requestItem(deps, member, { mediaKey: 'isbn:book:9780441013593', bookFormat: 'audiobook' })
    expect(vi.mocked(saveLibraryState).mock.calls.map(([, userId, input]) => [userId, input])).toEqual([
      ['member', { mediaKey: 'tmdb:movie:550', kind: 'movie' }],
      ['member', { mediaKey: 'tmdb:tv:1399', kind: 'tv' }],
      ['member', { mediaKey: 'isbn:book:9780441013593', kind: 'book' }],
    ])
  })

  it('likes an album and a song, read once for the request and the mark [spec: requests/marks-list]', async () => {
    const deps = fakeDeps()
    await requestItem(deps, member, { mediaKey: albumKey })
    expect(createRequest).toHaveBeenLastCalledWith(deps, member, { mediaKey: albumKey }, undefined, {
      title: 'OK Computer',
      year: '1997',
      imageUrl: 'https://img.test/thumb.jpg',
    })
    expect(saveReadMusicAlbum).toHaveBeenCalledWith(deps, 'member', albumKey, album)

    await requestItem(deps, member, { mediaKey: songKey })
    expect(createRequest).toHaveBeenLastCalledWith(deps, member, { mediaKey: songKey }, undefined, {
      title: 'Paranoid Android · Radiohead',
      year: null,
      imageUrl: null,
    })
    expect(setFavoriteSong).toHaveBeenCalledWith(
      deps,
      'member',
      expect.objectContaining({
        mediaKey: songKey,
        externalId: mbid,
        title: 'Paranoid Android',
        artists: ['Radiohead'],
      }),
      true,
    )
    expect(deps.musicDetail?.album).toHaveBeenCalledTimes(1)
    expect(deps.musicDetail?.recording).toHaveBeenCalledTimes(1)
  })

  it('leaves a work the member already marked alone [spec: requests/marks-list]', async () => {
    const deps = fakeDeps({ library: ['tmdb:movie:550'], albums: [albumKey], songs: [songKey] })
    await requestItem(deps, member, { mediaKey: 'tmdb:movie:550' })
    await requestItem(deps, member, { mediaKey: albumKey })
    await requestItem(deps, member, { mediaKey: songKey })
    expect(saveLibraryState).not.toHaveBeenCalled()
    expect(saveReadMusicAlbum).not.toHaveBeenCalled()
    expect(setFavoriteSong).not.toHaveBeenCalled()
  })

  it('keeps the request when the mark cannot be made', async () => {
    const deps = fakeDeps()
    vi.mocked(saveLibraryState).mockRejectedValueOnce(new Error('D1 is busy'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(requestItem(deps, member, { mediaKey: 'tmdb:movie:550' })).resolves.toMatchObject({
      id: 'request',
    } satisfies Partial<RequestRecord>)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
