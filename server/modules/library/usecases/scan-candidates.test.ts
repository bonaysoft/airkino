import { MetadataBusyError } from '@server/kernel/errors'
import { MusicProviderError } from '@server/modules/metadata'
import { createAirMetaMusicAlbumBatch } from '@server/modules/metadata/gateways/airmeta-music-search'
import { createMetadataCloud } from '@server/modules/metadata/gateways/metadata-cloud'
import { describe, expect, it, vi } from 'vitest'
import { folderOf } from '../domain/scan-path'
import type { LibraryKindDeps, ScanMemo } from './kinds/kind'
import { prefetchCandidates, type ScannedFile, scanCandidates } from './scan-candidates'

const okComputer = {
  releaseGroupMbid: 'b1392450-e666-3926-a536-22c65f834433',
  title: 'OK Computer',
  names: [{ value: 'OK Computer', primary: true }],
  artist: 'Radiohead',
  artists: [{ name: 'Radiohead' }],
  releaseYear: '1997',
}
const unknownAlbum = {
  releaseGroupMbid: 'unknown-release-group',
  title: 'Unknown Album',
  artist: 'Nobody',
  artists: [{ name: 'Nobody' }],
  releaseYear: null,
}

const page = (results: readonly unknown[]) => ({ results, page: 1, totalResults: results.length, totalPages: 1 })

const guess = (title: string, creator: string | null) => ({
  title,
  creator,
  year: null,
  seasonNumber: null,
  episodeNumber: null,
})

const musicFile = (path: string, found = guess('OK Computer', 'Radiohead')): ScannedFile => ({
  collectionType: 'music',
  path,
  guess: found,
})

const files = [
  musicFile('Airtrove/Music/Radiohead/OK Computer/01 Airbag.flac'),
  musicFile('Airtrove/Music/Radiohead/OK Computer/02 Paranoid Android.flac'),
  musicFile('Airtrove/Music/Nobody/Unknown Album/01 Song.flac', guess('Unknown Album', 'Nobody')),
]

const keyOf = (file: ScannedFile) => `music:${folderOf(file.path)}/`

function depsWith({
  batched,
  albums,
}: {
  batched: (inputs: readonly { q?: string; artist?: string }[]) => Promise<unknown[]>
  albums: (input: { q?: string; artist?: string }) => Promise<unknown>
}) {
  const deps = {
    composedMusicSearch: { albums: vi.fn(albums), artists: vi.fn(), songs: vi.fn() },
    musicSearchBatch: { albums: vi.fn(batched) },
  }
  return deps
}

const libraryDeps = (deps: ReturnType<typeof depsWith>) => deps as unknown as LibraryKindDeps

describe('scan candidate prefetch [spec: library/scan-music-and-books]', () => {
  it('reads a page’s album folders in one batch, and each folder gets the candidates its own search gives', async () => {
    const answers = (input: { q?: string }) => page(input.q === 'OK Computer' ? [okComputer] : [unknownAlbum])
    const deps = depsWith({
      batched: async (inputs) => inputs.map(answers),
      albums: async (input) => answers(input),
    })
    const memo: ScanMemo = new Map()

    await prefetchCandidates(libraryDeps(deps), files, memo)

    expect(deps.musicSearchBatch.albums.mock.calls).toEqual([
      [
        [
          { q: 'OK Computer', page: 1, pageSize: 10, artist: 'Radiohead' },
          { q: 'Unknown Album', page: 1, pageSize: 10, artist: 'Nobody' },
        ],
      ],
    ])
    expect(deps.composedMusicSearch.albums).not.toHaveBeenCalled()
    expect([...memo.keys()]).toEqual([keyOf(files[0]!), keyOf(files[2]!)])

    const oneAtATime = depsWith({ batched: async () => [], albums: async (input) => answers(input) })
    for (const file of files) {
      expect(await memo.get(keyOf(file))).toEqual(await scanCandidates(libraryDeps(oneAtATime), file))
    }
  })

  it('asks AirMeta once per twenty album folders, however many albums the page holds [spec: library/scan-music-and-books]', async () => {
    const fetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const { requests } = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
      return Response.json(
        {
          responses: requests.map(({ path }) => ({
            status: 200,
            body: {
              items: [
                {
                  releaseGroup: new URL(path, 'https://airmeta.test').searchParams.get('q'),
                  title: 'Album',
                  artist: 'Artist',
                  artists: [{ mbid: 'artist', name: 'Artist' }],
                  firstReleaseDate: '1997-05-21',
                  primaryType: 'album',
                  secondaryTypes: [],
                  imageUrl: null,
                  thumbnailUrl: null,
                  fallbackImageUrl: null,
                },
              ],
              pagination: { page: 1, total: 1, totalPages: 1 },
              degraded: false,
            },
          })),
        },
        { status: 201 },
      )
    })
    const single = { albums: vi.fn(async () => page([])), artists: vi.fn(), songs: vi.fn() }
    const deps = {
      composedMusicSearch: single,
      musicSearchBatch: createAirMetaMusicAlbumBatch(createMetadataCloud('https://airmeta.test', fetch)),
    } as unknown as LibraryKindDeps
    const many = Array.from({ length: 25 }, (_, index) =>
      musicFile(`Airtrove/Music/Artist/Album ${index}/01 Track.flac`, guess(`Album ${index}`, 'Artist')),
    )
    const memo: ScanMemo = new Map()

    await prefetchCandidates(deps, many, memo)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).requests.length as number)).toEqual([
      20, 5,
    ])
    expect(single.albums).not.toHaveBeenCalled()
    expect(memo.size).toBe(25)
  })

  it('asks again without the artist when the batch found no album by that artist', async () => {
    const answers = (input: { artist?: string }) => page(input.artist ? [] : [unknownAlbum])
    const deps = depsWith({
      batched: async (inputs) => inputs.map(answers),
      albums: async (input) => answers(input),
    })
    const memo: ScanMemo = new Map()

    await prefetchCandidates(libraryDeps(deps), [files[2]!], memo)

    expect(deps.musicSearchBatch.albums.mock.calls.map(([inputs]) => inputs)).toEqual([
      [{ q: 'Unknown Album', page: 1, pageSize: 10, artist: 'Nobody' }],
      [{ q: 'Unknown Album', page: 1, pageSize: 10 }],
    ])
    const oneAtATime = depsWith({ batched: async () => [], albums: async (input) => answers(input) })
    expect(await memo.get(keyOf(files[2]!))).toEqual(await scanCandidates(libraryDeps(oneAtATime), files[2]!))
  })

  it('reads one folder at a time when the batch could not read it, and keeps the rest of the page', async () => {
    const deps = depsWith({
      batched: async () => [null, page([unknownAlbum])],
      albums: async () => page([okComputer]),
    })
    const memo: ScanMemo = new Map()

    await prefetchCandidates(libraryDeps(deps), [files[0]!, files[2]!], memo)

    expect(deps.composedMusicSearch.albums.mock.calls.map(([input]) => input)).toEqual([
      { q: 'OK Computer', page: 1, pageSize: 10, artist: 'Radiohead' },
    ])
    expect([...memo.keys()]).toEqual([keyOf(files[0]!), keyOf(files[2]!)])
    expect(await memo.get(keyOf(files[0]!))).toEqual([
      expect.objectContaining({ best: true, album: expect.objectContaining({ title: 'OK Computer' }) }),
    ])
  })

  it('leaves a folder the catalog could not answer out of the memo, so the file asks again', async () => {
    const deps = depsWith({
      batched: async () => [null],
      albums: async () => Promise.reject(new MusicProviderError('Music search could not be read (502)', 502, 'X')),
    })
    const memo: ScanMemo = new Map()

    await expect(prefetchCandidates(libraryDeps(deps), [files[0]!], memo)).resolves.toBeUndefined()
    expect(memo.size).toBe(0)
  })

  it('stops the page for the catalog to clear when a folder’s own search finds it busy [spec: metadata/busy-pauses-background-work]', async () => {
    const busy = new MetadataBusyError(60)
    const deps = depsWith({ batched: async () => [null], albums: async () => Promise.reject(busy) })

    await expect(prefetchCandidates(libraryDeps(deps), [files[0]!], new Map())).rejects.toBe(busy)
  })
})
