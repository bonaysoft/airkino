import {
  memoryConnectorPlaylists,
  memorySongAvailability,
  memorySongLists,
  memorySongs,
} from '@server/test-support/memory-music'
import type { SongRecord } from '@server/usecases/ports'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  checkPlaylistRequests,
  disablePlaylistRequests,
  enablePlaylistRequests,
  SONGS_REQUESTED_PER_CHECK,
} from './playlist-requests'
import type { RequestRecord } from './ports'
import { createRequest, RequestAlreadyOpenError, RequestQuotaExceededError } from './requests'
import { readSongList } from './song-lists'

vi.mock('./requests', async (original) => ({
  ...(await original<typeof import('./requests')>()),
  createRequest: vi.fn(),
}))

type Seed = Partial<SongRecord> & Pick<SongRecord, 'provider' | 'externalId'>

function track(id: string, recording: string | null): Seed {
  return {
    id,
    provider: 'netease',
    externalId: id,
    title: id,
    artists: ['Artist'],
    musicbrainz: recording
      ? {
          status: 'matched',
          recordingKey: `musicbrainz:recording:${recording}`,
          albumKey: 'musicbrainz:release-group:album-1',
        }
      : { status: 'not_found', recordingKey: null, albumKey: null },
  }
}

function request(mediaKey: string, status: RequestRecord['status'] = 'approved'): RequestRecord {
  return {
    id: `request-${mediaKey}`,
    requestedByUserId: 'user-1',
    requesterName: 'Member',
    itemId: `item-${mediaKey}`,
    itemType: 'Audio',
    kind: 'music',
    mediaKey,
    seasonNumber: null,
    bookFormat: null,
    status,
    rejectionReason: null,
    downloadId: null,
    download: null,
    downloadOwnerId: null,
    display: { title: 'Song', year: null, imageUrl: null },
    subscriptionId: null,
    fulfilment: null,
    fulfilmentMessage: null,
    fulfilmentDetail: null,
    lastSearchedAt: null,
    nextSearchAt: null,
    nextAirDate: null,
    release: null,
    createdAt: 0,
    updatedAt: 0,
  }
}

function fixture(tracks: Seed[], existing: RequestRecord[] = []) {
  const songs = memorySongs(tracks)
  const lists = memorySongLists(songs)
  const playlists = memoryConnectorPlaylists({ 'connector-1': { userId: 'user-1', kind: 'netease' } })
  const setFulfilment = vi.fn(async () => undefined)
  const deps = {
    songsRepo: songs.repo,
    songListsRepo: lists.repo,
    connectorPlaylistsRepo: playlists.repo,
    songAvailabilityRepo: memorySongAvailability().repo,
    musicSourcesRepo: { findByPlatform: async () => null },
    membersRepo: { get: async () => ({ role: 'member' }) },
    requestsRepo: {
      listForRequester: async (_userId: string, keys: readonly string[]) =>
        existing.filter((item) => keys.includes(item.mediaKey)),
      setFulfilment,
    },
  } as unknown as Deps
  const markRequestsChecked = vi.spyOn(playlists.repo, 'markRequestsChecked')
  /** The synced playlist, chosen into a list of the member's holding these songs. */
  const ready = async () => {
    const synced = await playlists.repo.upsert(
      'connector-1',
      {
        externalId: 'remote-1',
        title: 'Road Trip',
        description: null,
        coverUrl: null,
        ownerName: 'Music Fan',
        trackCount: tracks.length,
        remoteUpdatedAt: null,
      },
      1,
    )
    const list = await lists.repo.create('user-1', 'Road Trip')
    await playlists.repo.setList(synced.id, list.id, 1)
    await lists.repo.replace(
      list.id,
      tracks.map((item) => item.id as string),
    )
    return { listId: list.id, playlistId: synced.id }
  }
  const current = async (playlistId: string) => (await playlists.repo.get(playlistId))!
  return { deps, setFulfilment, markRequestsChecked, ready, current, lists }
}

beforeEach(() => {
  vi.mocked(createRequest).mockReset()
  vi.mocked(createRequest).mockImplementation(async (_deps, _actor, input) => request(input.mediaKey))
})

describe('playlist automatic requests [spec: music/playlist-auto-download-matched]', () => {
  it('requests each matched song as the member, and counts the songs not on MusicBrainz', async () => {
    const f = fixture([track('t1', 'rec-1'), track('t2', null), track('t3', 'rec-3')])
    const { listId, playlistId } = await f.ready()

    const result = await enablePlaylistRequests(f.deps, 'user-1', listId)

    expect(result).toMatchObject({ requested: 2, unmatched: 1, automaticRequests: { enabled: true } })
    expect(result.automaticRequests.checkedAt).toEqual(expect.any(String))
    expect(f.markRequestsChecked).toHaveBeenCalledWith(playlistId, Date.parse(result.automaticRequests.checkedAt ?? ''))
    expect(createRequest).toHaveBeenCalledWith(
      f.deps,
      { userId: 'user-1', isAdmin: false },
      // Placed under the album the playlist matched it to.
      { mediaKey: 'musicbrainz:recording:rec-1', albumKey: 'musicbrainz:release-group:album-1' },
    )
    expect(createRequest).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      mediaKey: expect.stringContaining('t2'),
    })
    // Approved songs wait for the next scheduled search, a batch at a time.
    expect(f.setFulfilment).toHaveBeenCalledWith(
      'request-musicbrainz:recording:rec-1',
      expect.objectContaining({ nextSearchAt: expect.any(Number) }),
      expect.any(Number),
    )
  })

  it('requests only the songs not already requested, so a song matched later is requested on the next check', async () => {
    const f = fixture([track('t1', 'rec-1'), track('t3', 'rec-3')], [request('musicbrainz:recording:rec-1')])
    const { listId, playlistId } = await f.ready()
    await enablePlaylistRequests(f.deps, 'user-1', listId)
    vi.mocked(createRequest).mockClear()

    await checkPlaylistRequests(f.deps, await f.current(playlistId))

    expect(createRequest).toHaveBeenCalledTimes(1)
    expect(createRequest).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      mediaKey: 'musicbrainz:recording:rec-3',
      albumKey: 'musicbrainz:release-group:album-1',
    })
  })

  it('requests a batch per check, so a long playlist is requested over several checks', async () => {
    const f = fixture(
      Array.from({ length: SONGS_REQUESTED_PER_CHECK + 5 }, (_, index) => track(`t${index}`, `rec-${index}`)),
    )
    const { listId } = await f.ready()
    expect(await enablePlaylistRequests(f.deps, 'user-1', listId)).toMatchObject({
      requested: SONGS_REQUESTED_PER_CHECK,
    })
    expect(createRequest).toHaveBeenCalledTimes(SONGS_REQUESTED_PER_CHECK)
  })

  it('skips a song already requested elsewhere, and stops on an unexpected failure', async () => {
    vi.mocked(createRequest)
      .mockRejectedValueOnce(new RequestAlreadyOpenError('open'))
      .mockImplementationOnce(async (_deps, _actor, input) => request(input.mediaKey))
    const f = fixture([track('t1', 'rec-1'), track('t3', 'rec-3')])
    const { listId } = await f.ready()
    expect(await enablePlaylistRequests(f.deps, 'user-1', listId)).toMatchObject({ requested: 1 })

    vi.mocked(createRequest).mockRejectedValueOnce(new Error('D1 is down'))
    await expect(enablePlaylistRequests(f.deps, 'user-1', listId)).rejects.toThrow('D1 is down')
  })

  it('offers automatic requests on synced playlists only', async () => {
    const f = fixture([])
    const liked = await f.lists.repo.likedSongs('user-1')
    await expect(enablePlaylistRequests(f.deps, 'user-1', liked.id)).rejects.toMatchObject({ status: 400 })
    await expect(enablePlaylistRequests(f.deps, 'user-1', 'no-such-list')).rejects.toMatchObject({ status: 404 })
    // Another member's playlist is not theirs to change.
    const { listId } = await f.ready()
    await expect(enablePlaylistRequests(f.deps, 'user-2', listId)).rejects.toMatchObject({ status: 404 })
  })

  it('stops requesting when the member has used their weekly quota', async () => {
    vi.mocked(createRequest).mockRejectedValue(new RequestQuotaExceededError('music', 1, null))
    const f = fixture([track('t1', 'rec-1'), track('t3', 'rec-3')])
    const { listId } = await f.ready()

    expect(await enablePlaylistRequests(f.deps, 'user-1', listId)).toMatchObject({ requested: 0 })
    expect(createRequest).toHaveBeenCalledTimes(1)
  })

  it('shows each song with the member request for it, and turning it off keeps what was requested', async () => {
    const f = fixture([track('t1', 'rec-1'), track('t2', null)], [request('musicbrainz:recording:rec-1', 'completed')])
    const { listId } = await f.ready()

    const details = await readSongList(f.deps, 'user-1', listId)
    expect(details?.tracks.map((item) => item.request)).toEqual([
      { id: 'request-musicbrainz:recording:rec-1', stage: 'completed' },
      null,
    ])

    await enablePlaylistRequests(f.deps, 'user-1', listId)
    expect(await disablePlaylistRequests(f.deps, 'user-1', listId)).toMatchObject({
      automaticRequests: { enabled: false },
      requested: 0,
    })
  })

  it('requests nothing for a playlist with automatic requests off', async () => {
    const f = fixture([track('t1', 'rec-1')])
    const { listId, playlistId } = await f.ready()
    await checkPlaylistRequests(f.deps, await f.current(playlistId))
    expect(createRequest).not.toHaveBeenCalled()

    await enablePlaylistRequests(f.deps, 'user-1', listId)
    await disablePlaylistRequests(f.deps, 'user-1', listId)
    vi.mocked(createRequest).mockClear()
    await checkPlaylistRequests(f.deps, await f.current(playlistId))
    expect(createRequest).not.toHaveBeenCalled()
  })
})
