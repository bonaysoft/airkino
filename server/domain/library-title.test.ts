import { describe, expect, it } from 'vitest'
import { compareLibraryTitles, isAnimation, matchesLibraryKind } from './library-title'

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
