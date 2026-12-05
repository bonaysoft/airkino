import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { readMusicPageState } from './music-page-state'

const id = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const artist = `musicbrainz:artist:${id}`
const album = `musicbrainz:release-group:${id}`
const song = `musicbrainz:recording:${id}`
const alias = 'musicbrainz:release-group:a74b1b7f-71a5-4011-9441-d0b5e4122712'
const links = { trackStream: (id: string) => `/stream/${id}` }

function fixture() {
  const listForRequester = vi.fn(async () => [
    { id: 'rejected', status: 'rejected' },
    { id: 'active', status: 'approved' },
  ])
  const listTracks = vi.fn(async () => [
    {
      id: 'file',
      createdAt: 0,
      recordingKey: song,
      discNumber: 1,
      trackNumber: 1,
      format: 'flac',
      album: { id: 'album', albumKey: album, artistKey: artist, genres: [], tracks: [], createdAt: 0 },
    },
  ])
  const listLibrary = vi.fn(async () => [{ externalId: alias }, { externalId: song }])
  const find = vi.fn(async () => ({ id: 'favorites' }))
  const getDetails = vi.fn(async () => ({ tracks: [{ mediaKey: song }] }))
  const deps = {
    requestsRepo: {
      listForRequester,
      listForItems: listForRequester,
      listOpenByKeyPrefix: vi.fn(async () => []),
    },
    subscriptionsRepo: {
      get: vi.fn(async () => ({
        id: 'follow',
        userId: 'member',
        subject: 'artist',
        subjectKey: artist,
        mode: 'auto',
        scope: 'new',
        bookFormats: null,
        known: null,
        newCount: 0,
        display: { title: 'Radiohead', subtitle: null, imageUrl: null },
        nextCheckAt: null,
        checkedAt: null,
        createdAt: 0,
        endedAt: null,
      })),
    },
    musicLibraryRepo: { listTracks },
    musicCollectionsRepo: { listLibrary, find, getDetails },
  } as unknown as Deps
  return { deps, listForRequester, listTracks, listLibrary, find, getDetails }
}

describe('music detail member state', () => {
  it('combines album inventory, requests for both IDs, saved state, and favorites', async () => {
    const f = fixture()
    await expect(readMusicPageState(f.deps, 'member', album, alias, artist, links)).resolves.toMatchObject({
      request: { id: 'active' },
      tracks: [{ id: 'file', streamUrl: '/stream/file' }],
      heldAlbum: { mediaKey: album },
      artistAlbums: [{ mediaKey: album }],
      savedAlbums: [{ externalId: alias }],
      favoriteKeys: [song],
    })
    // An album's request is the library's, whoever made it (ADR 0022).
    expect(f.deps.requestsRepo.listForItems).toHaveBeenCalledWith('member', [album, alias])
    expect(f.getDetails).toHaveBeenCalledWith('member', 'favorites')
  })

  it('looks up only the recording inventory and its request on a song', async () => {
    const f = fixture()
    f.listForRequester.mockResolvedValueOnce([])
    await expect(readMusicPageState(f.deps, 'member', song, undefined, undefined, links)).resolves.toMatchObject({
      request: null,
      tracks: [{ recordingKey: song }],
      artistAlbums: [],
      savedAlbums: [],
      favoriteKeys: [],
    })
    expect(f.listTracks).toHaveBeenCalledExactlyOnceWith(undefined, song)
    expect(f.listLibrary).not.toHaveBeenCalled()
    expect(f.find).not.toHaveBeenCalled()
  })

  it('loads the artist’s held and saved album views and the member’s follow, without fetching favorites', async () => {
    const f = fixture()
    await expect(readMusicPageState(f.deps, 'member', artist, undefined, undefined, links)).resolves.toMatchObject({
      request: null,
      follow: { subjectKey: artist, mode: 'auto', scope: 'new', title: 'Radiohead' },
      heldAlbum: null,
      artistAlbums: [{ mediaKey: album }],
      savedAlbums: [{ externalId: alias }, { externalId: song }],
      // The artist's held tracks, so each album row shows how much of it is held.
      tracks: [{ id: 'file', recordingKey: song, albumKey: album }],
      favoriteKeys: [],
    })
    expect(f.find).not.toHaveBeenCalled()
  })
})
