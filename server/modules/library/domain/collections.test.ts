import { describe, expect, it } from 'vitest'
import { collectionName, collectionPartState, moveEntry } from './collections'

describe('collections', () => {
  it('drops the series word TMDB adds to a collection name', () => {
    expect(collectionName('沙丘（系列）')).toBe('沙丘')
    expect(collectionName('指环王(系列)')).toBe('指环王')
    expect(collectionName('Dune Collection')).toBe('Dune')
    expect(collectionName('Top rated')).toBe('Top rated')
    expect(collectionName('Collection')).toBe('Collection')
  })

  it('says whether each part is in the library, missing or not released yet [spec: collections/parts-in-order]', () => {
    const today = '2026-12-02'
    expect(collectionPartState({ releaseDate: '2021-09-15', inLibrary: true }, today)).toBe('library')
    expect(collectionPartState({ releaseDate: '2024-02-27', inLibrary: false }, today)).toBe('missing')
    expect(collectionPartState({ releaseDate: '2026-12-02', inLibrary: false }, today)).toBe('missing')
    expect(collectionPartState({ releaseDate: '2026-12-18', inLibrary: false }, today)).toBe('unreleased')
    expect(collectionPartState({ releaseDate: null, inLibrary: false }, today)).toBe('unreleased')
  })

  it('moves one entry to a new place and keeps the rest in order', () => {
    expect(moveEntry(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveEntry(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(moveEntry(['a', 'b', 'c'], 1, 9)).toEqual(['a', 'c', 'b'])
    expect(moveEntry(['a', 'b', 'c'], 5, 0)).toEqual(['a', 'b', 'c'])
  })
})
