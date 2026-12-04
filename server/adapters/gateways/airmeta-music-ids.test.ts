import type { MetadataRead } from '@server/usecases/ports'
import { describe, expect, it, vi } from 'vitest'
import { createAirMetaMusicIds } from './airmeta-music-ids'

describe("AirMeta's music ids", () => {
  it('reads /v1/ids for each item in one batch, with the hints it has [spec: music/not-yet-in-musicbrainz]', async () => {
    const batch = vi.fn(async (reads: MetadataRead[]) =>
      [
        {
          status: 200,
          body: {
            source: 'deezer',
            type: 'track',
            id: '3135556',
            musicbrainz: { recording: 'r-mbid', releaseGroup: 'g-mbid', artist: 'a-mbid' },
            via: 'isrc',
            title: 'Harder, Better, Faster, Stronger',
            artist: 'Daft Punk',
            checkedAt: '2026-12-04T00:00:00Z',
          },
        },
        { status: 200, body: { musicbrainz: null, title: 'Unknown', artist: null } },
        { status: 404, body: { type: 'not-found' } },
        { status: 502, body: null },
      ].slice(0, reads.length),
    )
    const ids = createAirMetaMusicIds({ batch })

    const matches = await ids.match([
      { source: 'deezer', type: 'track', id: '3135556' },
      { source: 'spotify', type: 'album', id: '4LH4d3cOWNNsVw41Gqt2kv', title: 'Kid A', artist: 'Radiohead' },
      { source: 'applemusic', type: 'artist', id: '1' },
      { source: 'deezer', type: 'album', id: '2' },
    ])

    expect(batch).toHaveBeenCalledTimes(1)
    expect(batch.mock.calls[0][0]).toEqual([
      { provider: 'ids', path: 'deezer/track/3135556' },
      { provider: 'ids', path: 'spotify/album/4LH4d3cOWNNsVw41Gqt2kv?title=Kid+A&artist=Radiohead' },
      { provider: 'ids', path: 'applemusic/artist/1' },
      { provider: 'ids', path: 'deezer/album/2' },
    ])
    expect(matches).toEqual([
      {
        musicbrainz: { recording: 'r-mbid', releaseGroup: 'g-mbid', artist: 'a-mbid' },
        title: 'Harder, Better, Faster, Stronger',
        artist: 'Daft Punk',
      },
      { musicbrainz: null, title: 'Unknown', artist: null },
      null,
      undefined,
    ])
  })

  it('reads nothing for no items, and fails when AirMeta cannot be reached', async () => {
    const batch = vi.fn(async () => {
      throw new Error('AirMeta batch failed: 503')
    })
    const ids = createAirMetaMusicIds({ batch })
    await expect(ids.match([])).resolves.toEqual([])
    expect(batch).not.toHaveBeenCalled()
    await expect(ids.match([{ source: 'deezer', type: 'track', id: '1' }])).rejects.toThrow('503')
  })
})
