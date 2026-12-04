import type { RecordingCandidate } from '@server/domain/music-match'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { evaluateMusicCollectionSubscription } from './media-subscriptions'
import { matchMusicTracks } from './music-matching'
import { MusicProviderError, type MusicTrackRecord } from './ports'

vi.mock('./media-sources', () => ({
  resolveMusicTargets: async () => ({ musicbrainz: { baseUrl: 'mb' }, coverArt: { baseUrl: 'caa' } }),
}))
vi.mock('./media-subscriptions', () => ({ evaluateMusicCollectionSubscription: vi.fn(async () => undefined) }))

const NOW = new Date('2026-12-04T00:00:00.000Z')

function song(id: string, title: string): MusicTrackRecord {
  return {
    id,
    provider: 'netease',
    externalId: id,
    mediaKey: `netease:track:${id}`,
    title,
    artists: ['Radiohead'],
    release: null,
    coverUrl: null,
    durationMs: 383_000,
    isrcs: [],
    musicbrainz: { status: 'pending', recordingKey: null, albumKey: null },
  }
}

const paranoid: RecordingCandidate = {
  mbid: 'rec-1',
  title: 'Paranoid Android',
  disambiguation: null,
  artists: ['Radiohead'],
  lengthMs: 383_500,
  releases: [
    {
      releaseGroupMbid: 'rg-1',
      title: 'OK Computer',
      primaryType: 'Album',
      secondaryTypes: [],
      status: 'Official',
      date: '1997-05-21',
    },
  ],
}

function fixture(tracks: MusicTrackRecord[], search: (title: string) => Promise<RecordingCandidate[]>) {
  const listTracksToMatch = vi.fn(async () => tracks)
  const setMusicBrainzMatch = vi.fn(async () => undefined)
  const listEnabledMusicCollections = vi.fn(async () => [
    { id: 'subscription-1', userId: 'user-1', subjectKey: 'playlist-1' },
  ])
  const findRecordings = vi.fn(async (_targets: unknown, input: { title: string }) => search(input.title))
  const deps = {
    musicCollectionsRepo: { listTracksToMatch, setMusicBrainzMatch },
    mediaSubscriptionsRepo: { listEnabledMusicCollections },
    musicProvider: { findRecordings },
  } as unknown as Deps
  return { deps, listTracksToMatch, setMusicBrainzMatch, findRecordings }
}

describe('matchMusicTracks [spec: music/playlist-songs-matched]', () => {
  it('ties a known song to its recording and album, marks an unknown one, and looks unknown ones up again after a week', async () => {
    const f = fixture([song('1', 'Paranoid Android'), song('2', 'Unknown Demo')], async (title) =>
      title === 'Paranoid Android' ? [paranoid] : [],
    )

    expect(await matchMusicTracks(f.deps, NOW)).toEqual({ matched: 1, notFound: 1 })

    expect(f.listTracksToMatch).toHaveBeenCalledWith('2026-11-27T00:00:00.000Z', 50)
    expect(f.findRecordings).toHaveBeenCalledWith(expect.anything(), { title: 'Paranoid Android', artist: 'Radiohead' })
    expect(f.setMusicBrainzMatch).toHaveBeenNthCalledWith(1, '1', {
      recordingKey: 'musicbrainz:recording:rec-1',
      albumKey: 'musicbrainz:release-group:rg-1',
      checkedAt: NOW.toISOString(),
    })
    expect(f.setMusicBrainzMatch).toHaveBeenNthCalledWith(2, '2', {
      recordingKey: null,
      albumKey: null,
      checkedAt: NOW.toISOString(),
    })
  })

  it('then checks each playlist with automatic requests, also when no song was left to match [spec: music/playlist-auto-download-matched]', async () => {
    const f = fixture([song('1', 'Paranoid Android')], async () => [paranoid])
    await matchMusicTracks(f.deps, NOW)
    expect(evaluateMusicCollectionSubscription).toHaveBeenCalledWith(f.deps, 'user-1', 'playlist-1')

    vi.mocked(evaluateMusicCollectionSubscription).mockClear()
    // A long playlist is requested a batch per run, so the rest come on runs with nothing to match.
    await matchMusicTracks(fixture([], async () => []).deps, NOW)
    expect(evaluateMusicCollectionSubscription).toHaveBeenCalledOnce()
  })

  it('goes on with the other playlists when one fails to request its songs', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(evaluateMusicCollectionSubscription).mockRejectedValueOnce(new Error('quota store down'))
    await expect(matchMusicTracks(fixture([], async () => []).deps, NOW)).resolves.toEqual({ matched: 0, notFound: 0 })
    expect(error).toHaveBeenCalledWith(expect.stringContaining('music.playlist.requests.failed'))
    error.mockRestore()
  })

  it('waits and asks again when MusicBrainz is busy, so one busy answer does not stop the run', async () => {
    let calls = 0
    const f = fixture([song('1', 'Paranoid Android'), song('2', 'Paranoid Android')], async () => {
      calls += 1
      if (calls === 2) throw new MusicProviderError('busy', 502, 'MUSICBRAINZ_REQUEST_FAILED')
      return [paranoid]
    })
    const pause = vi.fn(async () => undefined)
    expect(await matchMusicTracks(f.deps, NOW, 50, pause)).toEqual({ matched: 2, notFound: 0 })
    expect(f.findRecordings).toHaveBeenCalledTimes(3)
    expect(pause).toHaveBeenCalledOnce()
  })

  it('leaves the rest unchecked when MusicBrainz stays unreachable', async () => {
    const f = fixture([song('1', 'Paranoid Android'), song('2', 'Airbag')], async () => {
      throw new MusicProviderError('busy', 429, 'MUSICBRAINZ_REQUEST_FAILED')
    })
    const pause = vi.fn(async () => undefined)
    expect(await matchMusicTracks(f.deps, NOW, 50, pause)).toEqual({ matched: 0, notFound: 0 })
    expect(f.findRecordings).toHaveBeenCalledTimes(3)
    expect(pause).toHaveBeenCalledTimes(2)
    expect(f.setMusicBrainzMatch).not.toHaveBeenCalled()
  })
})
