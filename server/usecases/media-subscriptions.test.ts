import type { MusicCollectionDetails, MusicCollectionSummary } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  disableMusicCollectionSubscription,
  enableMusicCollectionSubscription,
  evaluateMusicCollectionSubscription,
  getMusicCollectionWithSubscription,
  SONGS_REQUESTED_PER_CHECK,
} from './media-subscriptions'
import type { MediaSubscriptionRecord, RequestRecord } from './ports'
import { createRequest, RequestAlreadyOpenError, RequestQuotaExceededError } from './requests'

vi.mock('./requests', async (original) => ({
  ...(await original<typeof import('./requests')>()),
  createRequest: vi.fn(),
}))

const collection: MusicCollectionSummary & { userId: string; connectorId: string } = {
  id: 'playlist-1',
  userId: 'user-1',
  connectorId: 'connector-1',
  kind: 'playlist',
  provider: 'netease',
  externalId: 'remote-1',
  title: 'Road Trip',
  description: null,
  coverUrl: null,
  ownerName: 'Music Fan',
  trackCount: 3,
  libraryAddedAt: '2026-07-20T00:00:00.000Z',
  remoteUpdatedAt: null,
  lastSyncedAt: null,
  createdAt: '2026-07-20T00:00:00.000Z',
  updatedAt: '2026-07-20T00:00:00.000Z',
}

function track(id: string, recording: string | null): MusicCollectionDetails['tracks'][number] {
  return {
    id,
    provider: 'netease',
    externalId: id,
    mediaKey: `netease:track:${id}`,
    title: id,
    artists: ['Artist'],
    release: null,
    coverUrl: null,
    durationMs: null,
    isrcs: [],
    musicbrainz: recording
      ? {
          status: 'matched',
          recordingKey: `musicbrainz:recording:${recording}`,
          albumKey: 'musicbrainz:release-group:album-1',
        }
      : { status: 'not_found', recordingKey: null, albumKey: null },
    position: 1,
    addedAt: null,
    downloadStatus: 'available',
    downloadReason: null,
    downloadProviderCode: null,
    downloadCheckedAt: null,
    request: null,
  }
}

function request(mediaKey: string, status: RequestRecord['status'] = 'approved'): RequestRecord {
  return {
    id: `request-${mediaKey}`,
    requestedByUserId: 'user-1',
    requesterName: 'Member',
    mediaKey,
    seasonNumber: null,
    bookFormat: null,
    status,
    rejectionReason: null,
    downloadId: null,
    download: null,
    downloadOwnerId: null,
    display: { title: 'Song', year: null, imageUrl: null },
    follow: false,
    followScope: null,
    followFormat: null,
    followKnown: null,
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

function fixture(tracks: MusicCollectionDetails['tracks'], existing: RequestRecord[] = []) {
  let subscription: MediaSubscriptionRecord | null = null
  const setFulfilment = vi.fn(async () => undefined)
  const deps = {
    musicCollectionsRepo: {
      get: async () => collection,
      getDetails: async () => ({ ...collection, subscription: null, tracks }),
    },
    membersRepo: { get: async () => ({ role: 'member' }) },
    requestsRepo: {
      listForRequester: async (_userId: string, keys: readonly string[]) =>
        existing.filter((item) => keys.includes(item.mediaKey)),
      setFulfilment,
    },
    mediaSubscriptionsRepo: {
      find: async () => subscription,
      upsertMusicCollection: async (userId: string, subjectKey: string, input: { now: string }) => {
        subscription = {
          id: 'subscription-1',
          userId,
          subjectType: 'music_collection',
          subjectKey,
          enabled: true,
          lastEvaluatedAt: null,
          createdAt: input.now,
          updatedAt: input.now,
        }
        return subscription
      },
      disable: async () => (subscription ? { ...subscription, enabled: false } : null),
      markEvaluated: vi.fn(async () => undefined),
    },
  } as unknown as Deps
  return { deps, setFulfilment }
}

beforeEach(() => {
  vi.mocked(createRequest).mockReset()
  vi.mocked(createRequest).mockImplementation(async (_deps, _actor, input) => request(input.mediaKey))
})

describe('playlist automatic requests [spec: music/playlist-auto-download-matched]', () => {
  it('requests each matched song as the member, and counts the songs not on MusicBrainz', async () => {
    const f = fixture([track('t1', 'rec-1'), track('t2', null), track('t3', 'rec-3')])

    const result = await enableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')

    expect(result).toMatchObject({ requested: 2, unmatched: 1, subscription: { enabled: true } })
    // The song is shown as the playlist has it, so MusicBrainz is not asked again.
    expect(createRequest).toHaveBeenCalledWith(
      f.deps,
      { userId: 'user-1', isAdmin: false },
      { mediaKey: 'musicbrainz:recording:rec-1' },
      undefined,
      { title: 't1 · Artist', year: null, imageUrl: null },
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
    await enableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')
    vi.mocked(createRequest).mockClear()

    await evaluateMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')

    expect(createRequest).toHaveBeenCalledTimes(1)
    expect(createRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { mediaKey: 'musicbrainz:recording:rec-3' },
      undefined,
      expect.anything(),
    )
  })

  it('requests a batch per check, so a long playlist is requested over several checks', async () => {
    const f = fixture(
      Array.from({ length: SONGS_REQUESTED_PER_CHECK + 5 }, (_, index) => track(`t${index}`, `rec-${index}`)),
    )
    expect(await enableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')).toMatchObject({
      requested: SONGS_REQUESTED_PER_CHECK,
    })
    expect(createRequest).toHaveBeenCalledTimes(SONGS_REQUESTED_PER_CHECK)
  })

  it('skips a song already requested elsewhere, and stops on an unexpected failure', async () => {
    vi.mocked(createRequest)
      .mockRejectedValueOnce(new RequestAlreadyOpenError('open'))
      .mockImplementationOnce(async (_deps, _actor, input) => request(input.mediaKey))
    const f = fixture([track('t1', 'rec-1'), track('t3', 'rec-3')])
    expect(await enableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')).toMatchObject({ requested: 1 })

    vi.mocked(createRequest).mockRejectedValueOnce(new Error('D1 is down'))
    await expect(enableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')).rejects.toThrow('D1 is down')
  })

  it('offers automatic requests on synced playlists only', async () => {
    const f = fixture([])
    ;(f.deps.musicCollectionsRepo as unknown as { get: () => Promise<unknown> }).get = async () => ({
      ...collection,
      kind: 'album',
    })
    await expect(enableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')).rejects.toMatchObject({
      status: 400,
    })
  })

  it('stops requesting when the member has used their weekly quota', async () => {
    vi.mocked(createRequest).mockRejectedValue(new RequestQuotaExceededError('music', 1, null))
    const f = fixture([track('t1', 'rec-1'), track('t3', 'rec-3')])

    expect(await enableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')).toMatchObject({ requested: 0 })
    expect(createRequest).toHaveBeenCalledTimes(1)
  })

  it('shows each song with the member request for it, and turning it off keeps what was requested', async () => {
    const f = fixture([track('t1', 'rec-1'), track('t2', null)], [request('musicbrainz:recording:rec-1', 'completed')])

    const details = await getMusicCollectionWithSubscription(f.deps, 'user-1', 'playlist-1')
    expect(details?.tracks.map((item) => item.request)).toEqual([
      { id: 'request-musicbrainz:recording:rec-1', stage: 'completed' },
      null,
    ])

    await enableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')
    expect(await disableMusicCollectionSubscription(f.deps, 'user-1', 'playlist-1')).toMatchObject({
      subscription: { enabled: false },
      requested: 0,
    })
  })
})
