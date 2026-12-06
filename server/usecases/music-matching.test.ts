import type { RecordingCandidate } from '@server/domain/music-match'
import { MetadataBusyError } from '@server/kernel/errors'
import { MusicProviderError } from '@server/modules/metadata'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { matchMusicTracks } from './music-matching'
import { checkPlaylistRequests } from './playlist-requests'
import type { SongRecord } from './ports'

vi.mock('@server/modules/metadata', async (original) => ({
  ...(await original<typeof import('@server/modules/metadata')>()),
  resolveMusicTargets: async () => ({ musicbrainz: { baseUrl: 'mb' } }),
}))
vi.mock('./playlist-requests', () => ({ checkPlaylistRequests: vi.fn(async () => undefined) }))

const NOW = new Date('2026-12-04T00:00:00.000Z')
const PLAYLIST = { id: 'playlist-1', userId: 'user-1', listId: 'list-1', isRequestingSongs: true }

function song(id: string, title: string): SongRecord {
  return {
    id,
    provider: 'netease',
    externalId: id,
    mediaKey: `netease:track:${id}`,
    title,
    artists: ['Radiohead'],
    album: null,
    coverUrl: null,
    durationMs: 383_000,
    held: false,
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

function fixture(tracks: SongRecord[], search: (title: string) => Promise<RecordingCandidate[]>) {
  const listTracksToMatch = vi.fn(async () => tracks)
  const setMusicBrainzMatch = vi.fn(async () => undefined)
  const listRequestingSongs = vi.fn(async () => [PLAYLIST])
  const findRecordings = vi.fn(async (_targets: unknown, input: { title: string }) => search(input.title))
  const deps = {
    songsRepo: { listToMatch: listTracksToMatch, setMatch: setMusicBrainzMatch },
    connectorPlaylistsRepo: { listRequestingSongs },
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

    expect(f.listTracksToMatch).toHaveBeenCalledWith(Date.parse('2026-11-27T00:00:00.000Z'), 50)
    expect(f.findRecordings).toHaveBeenCalledWith(expect.anything(), { title: 'Paranoid Android', artist: 'Radiohead' })
    expect(f.setMusicBrainzMatch).toHaveBeenNthCalledWith(
      1,
      '1',
      {
        recordingKey: 'musicbrainz:recording:rec-1',
        albumKey: 'musicbrainz:release-group:rg-1',
        checkedAt: NOW.getTime(),
      },
      NOW.getTime(),
    )
    expect(f.setMusicBrainzMatch).toHaveBeenNthCalledWith(
      2,
      '2',
      {
        recordingKey: null,
        albumKey: null,
        checkedAt: NOW.getTime(),
      },
      NOW.getTime(),
    )
  })

  it('then checks each playlist with automatic requests, also when no song was left to match [spec: music/playlist-auto-download-matched]', async () => {
    const f = fixture([song('1', 'Paranoid Android')], async () => [paranoid])
    await matchMusicTracks(f.deps, NOW)
    expect(checkPlaylistRequests).toHaveBeenCalledWith(f.deps, PLAYLIST)

    vi.mocked(checkPlaylistRequests).mockClear()
    // A long playlist is requested a batch per run, so the rest come on runs with nothing to match.
    await matchMusicTracks(fixture([], async () => []).deps, NOW)
    expect(checkPlaylistRequests).toHaveBeenCalledOnce()
  })

  it('goes on with the other playlists when one fails to request its songs', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(checkPlaylistRequests).mockRejectedValueOnce(new Error('quota store down'))
    await expect(matchMusicTracks(fixture([], async () => []).deps, NOW)).resolves.toEqual({ matched: 0, notFound: 0 })
    expect(error).toHaveBeenCalledWith(expect.stringContaining('music.playlist.requests.failed'))
    error.mockRestore()
  })

  it('asks MusicBrainz once per song and leaves the rest for the next run when it cannot answer', async () => {
    const f = fixture([song('1', 'Paranoid Android'), song('2', 'Airbag')], async () => {
      throw new MusicProviderError('busy', 503, 'MUSICBRAINZ_REQUEST_FAILED')
    })
    expect(await matchMusicTracks(f.deps, NOW)).toEqual({ matched: 0, notFound: 0 })
    expect(f.findRecordings).toHaveBeenCalledOnce()
    expect(f.setMusicBrainzMatch).not.toHaveBeenCalled()
  })

  it('stops the run when AirMeta says it is busy, so the cooldown decides when to ask again', async () => {
    const f = fixture([song('1', 'Paranoid Android'), song('2', 'Airbag')], async () => {
      throw new MetadataBusyError(60)
    })
    await expect(matchMusicTracks(f.deps, NOW)).rejects.toBeInstanceOf(MetadataBusyError)
    expect(f.findRecordings).toHaveBeenCalledOnce()
    expect(f.setMusicBrainzMatch).not.toHaveBeenCalled()
  })
})
