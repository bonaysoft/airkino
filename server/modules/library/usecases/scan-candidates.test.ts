import { MetadataBusyError } from '@server/kernel/errors'
import { MusicProviderError } from '@server/modules/metadata'
import { createAirMetaBooks } from '@server/modules/metadata/gateways/airmeta-books'
import {
  createAirMetaMusicAlbumBatch,
  createAirMetaMusicSearch,
} from '@server/modules/metadata/gateways/airmeta-music-search'
import { createMetadataCloud } from '@server/modules/metadata/gateways/metadata-cloud'
import { bookWork } from '@server/test-support/composed-books'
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
  it('matches AirMeta names without changing album or book credits', async () => {
    const names = (value: string) => [{ value, locale: 'zh', primary: false, source: 'catalog' }]
    const pagination = { page: 1, pageSize: 10, total: 1, totalPages: 1 }
    const album = {
      releaseGroup: 'rg',
      title: 'Still Fantasy',
      names: names('依然范特西'),
      artist: 'Jay Chou',
      artists: [{ mbid: 'artist', name: 'Jay Chou', names: names('周杰倫') }],
    }
    const book = bookWork({
      title: 'Dune',
      localizedTitle: '沙丘',
      names: [...names('Dune'), ...names('沙丘魔堡')],
      authors: [{ id: 'OL1A', name: 'Frank Herbert', names: names('弗兰克·赫伯特') }],
    })
    const deps = {
      composedMusicSearch: createAirMetaMusicSearch(undefined, async () =>
        Response.json({ items: [album], pagination }),
      ),
      composedBooks: createAirMetaBooks(undefined, async () => Response.json({ items: [book], pagination })),
    } as unknown as LibraryKindDeps
    expect(await scanCandidates(deps, musicFile('01.flac', guess('依然范特西', '周杰伦')))).toMatchObject([
      { best: true, reason: 'title_and_creator', album: { title: 'Still Fantasy', artists: [{ name: 'Jay Chou' }] } },
    ])
    expect(
      await scanCandidates(deps, {
        collectionType: 'books',
        path: '沙丘魔堡.epub',
        guess: guess('沙丘魔堡', '弗兰克·赫伯特'),
      }),
    ).toMatchObject([{ best: true, reason: 'title_and_creator', book: { title: '沙丘', authors: ['Frank Herbert'] } }])
  })

  it('keeps different ISBNs in a chapter folder separate', async () => {
    const read = vi.fn(async (_kind: string, path: string) =>
      bookWork({ work: path.endsWith('3593') ? 'OL1W' : 'OL2W' }),
    )
    const deps = { composedBooks: { read } } as unknown as LibraryKindDeps
    const memo: ScanMemo = new Map()
    for (const [isbn, work] of [
      ['9780441013593', 'OL1W'],
      ['9780140328721', 'OL2W'],
    ]) {
      const file = {
        collectionType: 'books' as const,
        path: `Audiobooks/Parts/01 [${isbn}].mp3`,
        guess: guess('Parts', null),
      }
      expect(await scanCandidates(deps, file, memo)).toMatchObject([
        { reason: 'isbn', book: { mediaKey: `openlibrary:work:${work}` } },
      ])
    }
  })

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

  it('shares one failed lookup across tracks on the same page', async () => {
    const deps = depsWith({
      batched: async () => [null],
      albums: async () => Promise.reject(new MusicProviderError('Music search could not be read (502)', 502, 'X')),
    })
    const memo: ScanMemo = new Map()

    await expect(prefetchCandidates(libraryDeps(deps), [files[0]!], memo)).resolves.toBeUndefined()
    expect(memo.size).toBe(1)
    await expect(scanCandidates(libraryDeps(deps), files[0]!, memo)).rejects.toThrow('502')
  })

  it('stops the page for the catalog to clear when a folder’s own search finds it busy [spec: metadata/busy-pauses-background-work]', async () => {
    const busy = new MetadataBusyError(60)
    const deps = depsWith({ batched: async () => [null], albums: async () => Promise.reject(busy) })

    await expect(prefetchCandidates(libraryDeps(deps), [files[0]!], new Map())).rejects.toBe(busy)
  })
})
