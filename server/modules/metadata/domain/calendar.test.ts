import { describe, expect, it } from 'vitest'
import { buildCalendarEntries, calendarRangeDays, type MediaSchedule } from './calendar'

const december = { from: '2026-12-01', to: '2026-12-31' }

const nothingHeld = {
  held: { film: false, episodes: new Set<string>() },
  followed: new Set<number>(),
  airTimes: new Map<string, string>(),
}

function schedule(input: Partial<MediaSchedule> & { title: string }): MediaSchedule {
  return { posterUrl: null, animation: false, releases: [], episodes: [], externalIds: null, ...input }
}

describe('calendar entries', () => {
  it('groups films, series and animations, keeps only the range, ordered by date then title, with the times episodes air', () => {
    const entries = buildCalendarEntries(
      [
        {
          mediaKey: 'tmdb:tv:1',
          kind: 'tv',
          tmdbId: 1,
          ...nothingHeld,
          airTimes: new Map([['s3e9', '2026-12-22T02:00:00.000Z']]),
          schedule: schedule({
            title: 'Gilded',
            posterUrl: 'https://image.test/g.jpg',
            episodes: [
              { date: '2026-11-30', seasonNumber: 3, episodeNumber: 5, episodeTitle: null, seasonFinale: false },
              { date: '2026-12-22', seasonNumber: 3, episodeNumber: 9, episodeTitle: 'End', seasonFinale: true },
            ],
          }),
        },
        {
          mediaKey: 'tmdb:tv:2',
          kind: 'tv',
          tmdbId: 2,
          ...nothingHeld,
          schedule: schedule({
            title: 'Avatar',
            animation: true,
            episodes: [
              { date: '2026-12-22', seasonNumber: 2, episodeNumber: 1, episodeTitle: null, seasonFinale: false },
            ],
          }),
        },
        {
          mediaKey: 'tmdb:movie:3',
          kind: 'movie',
          tmdbId: 3,
          ...nothingHeld,
          schedule: schedule({
            title: 'Dune',
            releases: [
              { date: '2026-12-01', release: 'theatrical' },
              { date: '2027-01-01', release: 'digital' },
            ],
          }),
        },
      ],
      december,
    )

    expect(entries).toEqual([
      {
        id: 'tmdb:movie:3:theatrical',
        type: 'release',
        kind: 'movie',
        date: '2026-12-01',
        mediaKey: 'tmdb:movie:3',
        tmdbId: 3,
        title: 'Dune',
        posterUrl: null,
        status: 'saved',
        release: 'theatrical',
      },
      expect.objectContaining({ id: 'tmdb:tv:2:s2e1', kind: 'animation', date: '2026-12-22', title: 'Avatar' }),
      {
        id: 'tmdb:tv:1:s3e9',
        type: 'episode',
        kind: 'series',
        date: '2026-12-22',
        mediaKey: 'tmdb:tv:1',
        tmdbId: 1,
        title: 'Gilded',
        posterUrl: 'https://image.test/g.jpg',
        status: 'saved',
        seasonNumber: 3,
        episodeNumber: 9,
        episodeTitle: 'End',
        seasonFinale: true,
        airTime: '2026-12-22T02:00:00.000Z',
      },
    ])
  })

  it('orders same-day episodes of one title by id', () => {
    const entries = buildCalendarEntries(
      [
        {
          mediaKey: 'tmdb:tv:1',
          kind: 'tv',
          tmdbId: 1,
          ...nothingHeld,
          schedule: schedule({
            title: 'Show',
            episodes: [
              { date: '2026-12-02', seasonNumber: 1, episodeNumber: 2, episodeTitle: null, seasonFinale: false },
              { date: '2026-12-02', seasonNumber: 1, episodeNumber: 1, episodeTitle: null, seasonFinale: false },
              { date: '2026-12-02', seasonNumber: 1, episodeNumber: 2, episodeTitle: null, seasonFinale: false },
            ],
          }),
        },
      ],
      december,
    )
    expect(entries.map((entry) => entry.id)).toEqual(['tmdb:tv:1:s1e1', 'tmdb:tv:1:s1e2', 'tmdb:tv:1:s1e2'])
  })

  it('marks what the library holds, then what a followed season fetches once it airs', () => {
    const episodes = [1, 2, 3].map((episodeNumber) => ({
      date: `2026-12-0${episodeNumber}`,
      seasonNumber: 2,
      episodeNumber,
      episodeTitle: null,
      seasonFinale: false,
    }))
    const series = (followed: ReadonlySet<number> | 'all') =>
      buildCalendarEntries(
        [
          {
            mediaKey: 'tmdb:tv:1',
            kind: 'tv',
            tmdbId: 1,
            held: { film: false, episodes: new Set(['s2e1']) },
            followed,
            airTimes: new Map(),
            schedule: schedule({ title: 'Show', episodes }),
          },
        ],
        december,
      ).map((entry) => entry.status)
    expect(series(new Set([2]))).toEqual(['available', 'following', 'following'])
    expect(series('all')).toEqual(['available', 'following', 'following'])
    expect(series(new Set([1]))).toEqual(['available', 'saved', 'saved'])

    const film = (held: boolean) =>
      buildCalendarEntries(
        [
          {
            mediaKey: 'tmdb:movie:3',
            kind: 'movie',
            tmdbId: 3,
            held: { film: held, episodes: new Set() },
            followed: new Set(),
            airTimes: new Map(),
            schedule: schedule({ title: 'Dune', releases: [{ date: '2026-12-01', release: 'digital' }] }),
          },
        ],
        december,
      )[0].status
    expect(film(true)).toBe('available')
    expect(film(false)).toBe('saved')
  })

  it('counts both ends of a range', () => {
    expect(calendarRangeDays(december)).toBe(31)
    expect(calendarRangeDays({ from: '2026-12-31', to: '2026-12-31' })).toBe(1)
    expect(calendarRangeDays({ from: '2027-03-01', to: '2027-03-31' })).toBe(31)
  })
})
