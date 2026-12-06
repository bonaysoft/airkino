import { describe, expect, it } from 'vitest'
import {
  compareLibraryTitles,
  isAnimation,
  latestEpisodeAddition,
  matchesLibraryKind,
  NEW_EPISODES_WINDOW_MS,
} from './library-title'

describe('library titles', () => {
  it('lists animation as anime, apart from films and series [spec: films/library-anime]', () => {
    expect(isAnimation(['Animation', 'Family'])).toBe(true)
    expect(isAnimation(['剧情', '动画'])).toBe(true)
    expect(isAnimation(['アニメーション'])).toBe(true)
    expect(isAnimation(['Drama'])).toBe(false)

    const anime = { kind: 'tv' as const, anime: true }
    const film = { kind: 'movie' as const, anime: false }
    expect(matchesLibraryKind(anime, 'anime')).toBe(true)
    expect(matchesLibraryKind(anime, 'tv')).toBe(false)
    expect(matchesLibraryKind(anime, 'all')).toBe(true)
    expect(matchesLibraryKind(film, 'movie')).toBe(true)
    expect(matchesLibraryKind(film, 'tv')).toBe(false)
    expect(matchesLibraryKind(film, 'anime')).toBe(false)
  })

  it('orders by newest addition, rating or title', () => {
    const a = { addedAt: 1, title: 'Alien', rating: 8.5 }
    const b = { addedAt: 3, title: 'Brazil', rating: null }
    const c = { addedAt: 2, title: null, rating: 7 }
    const order = (sort: 'added' | 'rating' | 'title') =>
      [a, b, c].sort(compareLibraryTitles(sort)).map((title) => title.addedAt)
    expect(order('added')).toEqual([3, 2, 1])
    expect(order('rating')).toEqual([1, 2, 3])
    expect(order('title')).toEqual([1, 3, 2])
  })
})

describe('latest episode addition', () => {
  const day = 24 * 60 * 60 * 1000
  const file = (seasonNumber: number | null, episodeNumber: number | null, createdAt: number) => ({
    seasonNumber,
    episodeNumber,
    createdAt,
  })

  it('counts the episodes of the newest season that arrived within a week of the newest file [spec: home/new-episodes]', () => {
    const now = 100 * day
    const files = [
      file(1, 1, 10 * day),
      file(1, 2, 10 * day),
      file(2, 1, 20 * day),
      // The latest batch: three episodes of season 2, one in two versions.
      file(2, 2, now - 6 * day),
      file(2, 3, now - 2 * day),
      file(2, 3, now - 2 * day),
      file(2, 4, now),
      // A season 1 extra in the same week is not part of season 2's count.
      file(1, 3, now - day),
      // Files that do not name an episode are not counted.
      file(null, null, now - day),
    ]
    expect(latestEpisodeAddition(files)).toEqual({ seasonNumber: 2, episodeCount: 3 })
  })

  it('reads a series whose files all arrived within a week as added whole', () => {
    expect(latestEpisodeAddition([file(1, 1, 0), file(1, 2, NEW_EPISODES_WINDOW_MS)])).toBeNull()
    expect(latestEpisodeAddition([])).toBeNull()
    expect(latestEpisodeAddition([file(null, null, 0), file(null, null, 30 * day)])).toBeNull()
  })
})
