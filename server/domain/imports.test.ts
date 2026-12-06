import { describe, expect, it } from 'vitest'
import { chooseImportRequests, isImdbLink, parseImportListUrl, planImportItem } from './imports'

describe('parseImportListUrl', () => {
  it.each([
    [
      'https://letterboxd.com/dave/list/official-top-250-narrative-feature-films/',
      {
        provider: 'letterboxd',
        externalId: 'dave/official-top-250-narrative-feature-films',
        url: 'https://letterboxd.com/dave/list/official-top-250-narrative-feature-films/',
      },
    ],
    [
      'https://letterboxd.com/dave/list/best/page/3/?sort=x',
      { provider: 'letterboxd', externalId: 'dave/best', url: 'https://letterboxd.com/dave/list/best/' },
    ],
    [
      'letterboxd.com/dave/watchlist',
      { provider: 'letterboxd', externalId: 'dave/watchlist', url: 'https://letterboxd.com/dave/watchlist/' },
    ],
    [
      'https://letterboxd.com/dave/watchlist/',
      { provider: 'letterboxd', externalId: 'dave/watchlist', url: 'https://letterboxd.com/dave/watchlist/' },
    ],
    [
      'https://www.themoviedb.org/list/8203912-best-of-2020?language=zh-CN',
      { provider: 'tmdb', externalId: '8203912', url: 'https://www.themoviedb.org/list/8203912' },
    ],
    [
      'https://mdblist.com/lists/linaspurinis/top-watched-movies-of-the-week',
      {
        provider: 'mdblist',
        externalId: 'linaspurinis/top-watched-movies-of-the-week',
        url: 'https://mdblist.com/lists/linaspurinis/top-watched-movies-of-the-week',
      },
    ],
  ])('reads %s', (input, expected) => {
    expect(parseImportListUrl(input)).toEqual(expected)
  })

  it.each([
    'https://letterboxd.com/film/harakiri/',
    'https://www.imdb.com/list/ls055592025/',
    'https://www.imdb.com/title/tt0111161/',
    'https://www.themoviedb.org/movie/550',
    'https://mdblist.com/lists/someone',
    'https://example.com/list/1',
    'ftp://letterboxd.com/dave/list/best/',
    'not a link',
  ])('refuses %s', (input) => {
    expect(parseImportListUrl(input)).toBeNull()
  })
})

describe('isImdbLink', () => {
  it.each([
    ['https://www.imdb.com/list/ls055592025/', true],
    ['m.imdb.com/list/ls1', true],
    ['imdb.com', true],
    ['https://notimdb.com/list/1', false],
    ['https://mdblist.com/lists/a/imdb-top', false],
  ])('%s → %s', (input, expected) => {
    expect(isImdbLink(input)).toBe(expected)
  })
})

describe('planImportItem', () => {
  it('saves a new wanted title and requests it under the request policy', () => {
    expect(planImportItem(null, 'saved', 'request')).toEqual({
      save: true,
      watch: false,
      request: true,
      requestState: null,
    })
  })

  it('only saves a new wanted title under the save policy', () => {
    expect(planImportItem(null, 'saved', 'save')).toEqual({
      save: true,
      watch: false,
      request: false,
      requestState: 'none',
    })
  })

  it('marks a new watched title watched and never requests it', () => {
    expect(planImportItem(null, 'watched', 'request')).toEqual({
      save: false,
      watch: true,
      request: false,
      requestState: 'none',
    })
  })

  it('leaves a known title alone, and does not request it after the policy changes', () => {
    expect(planImportItem({ status: 'saved', requestState: 'none' }, 'saved', 'request')).toEqual({
      save: false,
      watch: false,
      request: false,
      requestState: 'none',
    })
    expect(planImportItem({ status: 'saved', requestState: 'requested' }, 'saved', 'request').request).toBe(false)
  })

  it('tries again for a title a quota held back, unless the source now only saves', () => {
    expect(planImportItem({ status: 'saved', requestState: null }, 'saved', 'request')).toMatchObject({
      save: false,
      request: true,
    })
    expect(planImportItem({ status: 'saved', requestState: null }, 'saved', 'save')).toMatchObject({
      request: false,
      requestState: 'none',
    })
  })

  it('marks a title watched when it moves from the watchlist to the history', () => {
    expect(planImportItem({ status: 'saved', requestState: 'requested' }, 'watched', 'request')).toEqual({
      save: false,
      watch: true,
      request: false,
      requestState: 'requested',
    })
  })
})

describe('chooseImportRequests', () => {
  const now = Date.parse('2026-12-05T00:00:00Z')
  const day = 24 * 60 * 60 * 1000
  const item = (key: string, daysAgo: number | null, retry = false) => ({
    mediaKey: key,
    at: daysAgo === null ? null : new Date(now - daysAgo * day).toISOString(),
    retry,
  })

  it('requests a short wanted list whole and a long one by its ten most recent marks [spec: imports/first-import-requests-recent]', () => {
    const short = Array.from({ length: 10 }, (_, index) => item(`short:${index}`, 400 + index))
    expect(chooseImportRequests(short, true, now).size).toBe(10)

    const long = [
      ...Array.from({ length: 12 }, (_, index) => item(`recent:${index}`, index + 1)),
      ...Array.from({ length: 5 }, (_, index) => item(`old:${index}`, 60 + index)),
      item('undated', null),
    ]
    const chosen = chooseImportRequests(long, true, now)
    expect([...chosen].sort()).toEqual(Array.from({ length: 10 }, (_, index) => `recent:${index}`).sort())
  })

  it('makes a later sync request recent and undated titles, never late-matched old ones', () => {
    const chosen = chooseImportRequests([item('new', 2), item('list', null), item('late', 200)], false, now)
    expect([...chosen].sort()).toEqual(['list', 'new'])
  })

  it('asks again for a title an earlier sync chose', () => {
    expect(chooseImportRequests([item('held-back', 300, true)], false, now)).toEqual(new Set(['held-back']))
  })
})
