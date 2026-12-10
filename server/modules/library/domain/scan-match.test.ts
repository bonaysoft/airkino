import type { StorageScanFileCandidate } from '@shared/types/library'
import type { BookSearchItem, MediaSearchItem, MusicAlbumSearchItem } from '@shared/types/metadata'
import { rankCandidates } from '@tftt/airfin-core'
import { describe, expect, it, vi } from 'vitest'
import { rankScanCandidates } from '../usecases/video-scan-candidates'
import { normalizeTitle, rankAlbumCandidates, rankBookCandidates } from './scan-match'

vi.mock(import('@tftt/airfin-core'), { spy: true })

const item = (id: number, kind: MediaSearchItem['kind'], title: string, year: string | null, originalTitle = title) =>
  ({
    id,
    kind,
    title,
    originalTitle,
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear: year,
    rating: null,
    genres: [],
  }) as MediaSearchItem

const videoId = (candidate: StorageScanFileCandidate) => (candidate.kind === 'video' ? candidate.media.id : null)

describe('rankScanCandidates', () => {
  it('ranks a title and year match first, then the title, then the year, keeping the search order otherwise', () => {
    const ranked = rankScanCandidates(
      { title: 'The.Zone of Interest', creator: null, year: 2023, seasonNumber: null, episodeNumber: null },
      'movies',
      [
        item(1, 'movie', 'Something Else', '2023'),
        item(2, 'movie', 'Unrelated', '1999'),
        item(3, 'tv', 'The Zone of Interest', '2020'),
        item(4, 'movie', '利益区域', '2023', 'The Zone of Interest'),
        item(5, 'person' as MediaSearchItem['kind'], 'The Zone of Interest', '2023'),
        item(6, 'movie', 'Also Unrelated', null),
      ],
    )
    expect(ranked.map((candidate) => [videoId(candidate), candidate.reason, candidate.best])).toEqual([
      [4, 'title_and_year', true],
      [3, 'title', false],
      [1, 'year', false],
      [2, 'search', false],
    ])
  })

  it('prefers the expected kind on a tie and offers no best guess when nothing matches', () => {
    const ranked = rankScanCandidates(
      { title: 'Severance', creator: null, year: null, seasonNumber: 1, episodeNumber: 3 },
      'tvshows',
      [item(1, 'movie', 'Severance', '2011'), item(2, 'tv', 'Severance', '2022')],
    )
    expect(ranked.map((candidate) => [videoId(candidate), candidate.best])).toEqual([
      [2, true],
      [1, false],
    ])
    expect(
      rankScanCandidates({ title: '', creator: null, year: null, seasonNumber: null, episodeNumber: null }, 'movies', [
        item(1, 'movie', 'Anything', null),
      ]),
    ).toEqual([expect.objectContaining({ reason: 'search', best: false })])
  })

  it('projects nonblank titles and distinguishes a movie and a series with the same TMDB ID', () => {
    const coreRank = vi.mocked(rankCandidates).mockClear()
    const series = item(1, 'tv', 'The Thing', '1982', ' ')
    const alias = item(2, 'movie', ' ', '1982', 'The Thing')
    const movie = item(1, 'movie', 'The Thing', '1982')
    const movieGuess = guess('The Thing', null, 1982)

    expect(rankScanCandidates(movieGuess, 'movies', [series, alias, movie])).toEqual([
      { kind: 'video', media: movie, reason: 'title_and_year', best: true },
      { kind: 'video', media: series, reason: 'title_and_year', best: false },
      { kind: 'video', media: alias, reason: 'title_and_year', best: false },
    ])
    expect(coreRank).toHaveBeenCalledExactlyOnceWith(
      movieGuess,
      [
        { id: 1, names: [{ value: 'The Thing', primary: true }], year: 1982, type: 'series' },
        { id: 2, names: [{ value: 'The Thing' }], year: 1982, type: 'movie' },
        {
          id: 1,
          names: [{ value: 'The Thing', primary: true }, { value: 'The Thing' }],
          year: 1982,
          type: 'movie',
        },
      ],
      { type: 'movie' },
    )
  })

  it('compares titles by their letters and digits only', () => {
    expect(normalizeTitle('Spider-Man: No Way Home!')).toBe('spider man no way home')
    expect(normalizeTitle('千与千寻')).toBe('千与千寻')
  })

  it('compares a title written in the other Chinese script as the same title', () => {
    expect(normalizeTitle('心太软')).toBe(normalizeTitle('心太軟'))
    expect(normalizeTitle('任贤齐')).toBe(normalizeTitle('任賢齊'))
  })
})

const album = (mbid: string, title: string, artist: string, year: string | null) =>
  ({ releaseGroupMbid: mbid, title, artist, artists: [{ name: artist }], releaseYear: year }) as MusicAlbumSearchItem
const book = (mediaKey: string, title: string, authors: string[], aliases: string[] = []) =>
  ({ mediaKey, title, authors, aliases, firstPublishYear: null }) as unknown as BookSearchItem
const guess = (title: string, creator: string | null, year: number | null = null) => ({
  title,
  creator,
  year,
  seasonNumber: null,
  episodeNumber: null,
})
const picked = (ranked: StorageScanFileCandidate[]) =>
  ranked.map((candidate) => [
    candidate.kind === 'album'
      ? candidate.album.releaseGroupMbid
      : candidate.kind === 'book'
        ? candidate.book.mediaKey
        : null,
    candidate.reason,
    candidate.best,
  ])

describe('rankAlbumCandidates [spec: library/scan-music-and-books]', () => {
  it('takes an album whose title and artist match, ahead of a namesake by another artist', () => {
    expect(
      picked(
        rankAlbumCandidates(guess('OK Computer', 'Radiohead', 1997), [
          album('cover', 'OK Computer', 'Tribute Band', '2006'),
          album('ok', 'OK Computer (Collector’s Edition)', 'Radiohead', '1997'),
        ]),
      ),
    ).toEqual([
      ['ok', 'title_and_creator', true],
      ['cover', 'title', false],
    ])
  })

  it('takes an album whose title and artist are written in the other Chinese script', () => {
    expect(
      picked(
        rankAlbumCandidates(guess('心太软', '任贤齐', 1996), [
          album('soft', '心太軟.很受傷', '任賢齊', '1997'),
          album('xintairuan', '心太軟', '任賢齊', '1996'),
        ]),
      ),
    ).toEqual([
      ['xintairuan', 'title_and_creator', true],
      ['soft', 'search', false],
    ])
  })

  it('takes an album with no artist named only when its year matches too', () => {
    const results = [album('a', 'Greatest Hits', 'Queen', '1981'), album('b', 'Greatest Hits', 'ABBA', '1975')]
    expect(picked(rankAlbumCandidates(guess('Greatest Hits', null), results)).map((row) => row[2])).toEqual([
      false,
      false,
    ])
    expect(picked(rankAlbumCandidates(guess('Greatest Hits', null, 1975), results))[0]).toEqual([
      'b',
      'title_and_year',
      true,
    ])
  })
})

describe('rankBookCandidates [spec: library/scan-music-and-books]', () => {
  it('reads either side of a dash as the title and wants the other among the authors', () => {
    const results = [book('ol:1', 'Dune Messiah', ['Frank Herbert']), book('ol:2', 'Dune', ['Frank Herbert'])]
    expect(picked(rankBookCandidates(guess('Dune', 'Frank Herbert'), results))[0]).toEqual([
      'ol:2',
      'title_and_creator',
      true,
    ])
    expect(picked(rankBookCandidates(guess('Frank Herbert', 'Dune'), results))[0]).toEqual([
      'ol:2',
      'title_and_creator',
      true,
    ])
  })

  it('takes a book named by its title alone, but not one whose named author differs', () => {
    const results = [book('db:1', '三体', ['刘慈欣'], ['The Three-Body Problem'])]
    expect(picked(rankBookCandidates(guess('The Three-Body Problem', null), results))[0]).toEqual([
      'db:1',
      'title',
      true,
    ])
    expect(picked(rankBookCandidates(guess('三体', '某某'), results))[0]).toEqual(['db:1', 'title', false])
  })
})
