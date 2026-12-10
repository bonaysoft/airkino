import type { BookSearchItem, MusicAlbumSearchItem } from '@shared/types/metadata'
import { rankAlbumCandidates, rankBookCandidates } from '@tftt/airfin-core'
import { describe, expect, it, vi } from 'vitest'
import { rankScanAlbums, rankScanBooks } from './named-scan-candidates'

vi.mock(import('@tftt/airfin-core'), { spy: true })

const guess = (title: string, creator: string | null, year: number | null = null) => ({
  title,
  creator,
  year,
  seasonNumber: null,
  episodeNumber: null,
})

describe('scan candidate projection [spec: library/scan-music-and-books]', () => {
  it('projects only the named album spellings, with their locale and primary flag, and projects the artist credits', () => {
    const coreRank = vi.mocked(rankAlbumCandidates).mockClear()
    const album = {
      releaseGroupMbid: 'mayday',
      title: 'Display title',
      names: [
        { value: '後青春期的詩', primary: false },
        { value: '後青春期的詩', primary: true, locale: null, source: 'musicbrainz' },
        { value: '後青春期的詩', primary: true, locale: 'zh-TW' },
        { value: ' 后青春期的诗 ', locale: 'zh-CN', primary: false, source: 'airmeta' },
        { value: '后青春期的诗' },
        { value: ' Display title ', primary: true },
        { value: ' ', primary: true },
      ],
      artist: '五月天 feat. Guest',
      artists: [{ name: '五月天' }, { name: 'Guest' }, { name: ' ' }],
      releaseYear: '2008',
    } as MusicAlbumSearchItem
    const parsed = guess('后青春期的诗', '五月天', 2008)

    expect(rankScanAlbums(parsed, [album])).toEqual([{ kind: 'album', album, reason: 'title_and_year', best: true }])
    expect(coreRank).toHaveBeenCalledExactlyOnceWith(parsed, [
      {
        id: 'mayday',
        title: 'Display title',
        names: [
          { value: '後青春期的詩', primary: true },
          { value: '后青春期的诗', locale: 'zh-CN', primary: false },
        ],
        artist: '五月天 feat. Guest',
        artists: ['五月天', 'Guest', ' '],
        releaseYear: 2008,
      },
    ])
  })

  it('uses the catalog title and aliases without stripping a title suffix', () => {
    const album: MusicAlbumSearchItem = {
      mediaKey: 'musicbrainz:release-group:ok',
      provider: 'musicbrainz',
      resourceType: 'release-group',
      mbid: 'ok',
      releaseGroupMbid: 'ok',
      title: 'OK Computer (Collector’s Edition)',
      names: [],
      artist: null,
      artists: [],
      releaseYear: '1997',
      firstReleaseDate: null,
      releaseDate: null,
      country: null,
      primaryType: null,
      secondaryTypes: [],
      disambiguation: null,
      coverArt: { frontUrl: null, frontThumbnailUrl: null, backUrl: null, backThumbnailUrl: null },
    }
    expect(rankScanAlbums(guess('OK Computer', 'Radiohead', 1997), [album])).toEqual([
      { kind: 'album', album, reason: 'year', best: false },
    ])
    const unnamed = { ...album, names: undefined }
    expect(rankScanAlbums(guess('OK Computer', null), [unnamed])).toEqual([
      { kind: 'album', album: unnamed, reason: 'search', best: false },
    ])
    const titled = { ...album, title: 'OK Computer' }
    const albums = Array.from({ length: 5 }, (_, index) => ({ ...titled, releaseGroupMbid: `album-${index}` }))
    expect(rankScanAlbums(guess('OK Computer', 'Radiohead'), albums)).toEqual(
      albums.slice(0, 4).map((item, index) => ({ kind: 'album', album: item, reason: 'title', best: index === 0 })),
    )
  })

  it('projects both book spellings once and passes the authors through', () => {
    const coreRank = vi.mocked(rankBookCandidates).mockClear()
    const book = {
      mediaKey: 'openlibrary:work:OL893415W',
      title: '沙丘',
      aliases: ['Dune'],
      authors: ['Frank Herbert', 'Brian Herbert'],
      firstPublishYear: 1965,
    } as BookSearchItem
    const parsed = guess('沙丘', 'Frank Herbert', 1965)

    expect(rankScanBooks(parsed, [book])).toEqual([{ kind: 'book', book, reason: 'title_and_creator', best: true }])
    expect(coreRank).toHaveBeenCalledExactlyOnceWith(parsed, [
      {
        id: book.mediaKey,
        title: 'Dune',
        localizedTitle: '沙丘',
        authors: ['Frank Herbert', 'Brian Herbert'],
        firstPublishYear: 1965,
      },
    ])
    expect(rankScanBooks(guess('Dune', null), [book])).toEqual([{ kind: 'book', book, reason: 'title', best: true }])
    expect(rankScanBooks(guess('Dune', 'Another author'), [book])).toEqual([
      { kind: 'book', book, reason: 'title', best: false },
    ])
    expect(rankScanBooks(guess('Dune', 'Frank'), [book])).toEqual([
      { kind: 'book', book, reason: 'title_and_creator', best: true },
    ])
    expect(rankScanBooks(guess('Dune', 'Frank Herbert Jr'), [book])).toEqual([
      { kind: 'book', book, reason: 'title_and_creator', best: true },
    ])
    const books = Array.from({ length: 5 }, (_, index) => ({ ...book, mediaKey: `openlibrary:work:OL${index}W` }))
    expect(rankScanBooks(parsed, books)).toEqual(
      books
        .slice(0, 4)
        .map((item, index) => ({ kind: 'book', book: item, reason: 'title_and_creator', best: index === 0 })),
    )
  })
})
