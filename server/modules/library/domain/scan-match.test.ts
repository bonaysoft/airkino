import type { MediaSearchItem } from '@shared/types/metadata'
import { describe, expect, it } from 'vitest'
import { normalizeTitle, rankScanCandidates } from './scan-match'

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

describe('rankScanCandidates', () => {
  it('ranks a title and year match first, then the title, then the year, keeping the search order otherwise', () => {
    const ranked = rankScanCandidates(
      { title: 'The.Zone of Interest', year: 2023, seasonNumber: null, episodeNumber: null },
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
    expect(ranked.map((candidate) => [candidate.media.id, candidate.reason, candidate.best])).toEqual([
      [4, 'title_and_year', true],
      [3, 'title', false],
      [1, 'year', false],
      [2, 'search', false],
    ])
  })

  it('prefers the expected kind on a tie and offers no best guess when nothing matches', () => {
    const ranked = rankScanCandidates(
      { title: 'Severance', year: null, seasonNumber: 1, episodeNumber: 3 },
      'tvshows',
      [item(1, 'movie', 'Severance', '2011'), item(2, 'tv', 'Severance', '2022')],
    )
    expect(ranked.map((candidate) => [candidate.media.id, candidate.best])).toEqual([
      [2, true],
      [1, false],
    ])
    expect(
      rankScanCandidates({ title: '', year: null, seasonNumber: null, episodeNumber: null }, 'movies', [
        item(1, 'movie', 'Anything', null),
      ]),
    ).toEqual([expect.objectContaining({ reason: 'search', best: false })])
  })

  it('compares titles by their letters and digits only', () => {
    expect(normalizeTitle('Spider-Man: No Way Home!')).toBe('spider man no way home')
    expect(normalizeTitle('千与千寻')).toBe('千与千寻')
  })
})
