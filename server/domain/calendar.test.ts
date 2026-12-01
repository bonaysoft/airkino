import { describe, expect, it } from 'vitest'
import { buildCalendarEntries, calendarRangeDays, type MediaSchedule } from './calendar'

const december = { from: '2026-12-01', to: '2026-12-31' }

function schedule(input: Partial<MediaSchedule> & { title: string }): MediaSchedule {
  return { posterUrl: null, animation: false, releases: [], episodes: [], ...input }
}

describe('calendar entries', () => {
  it('groups films, series and animations and keeps only the range, ordered by date then title', () => {
    const entries = buildCalendarEntries(
      [
        {
          mediaKey: 'tmdb:tv:1',
          kind: 'tv',
          tmdbId: 1,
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
        seasonNumber: 3,
        episodeNumber: 9,
        episodeTitle: 'End',
        seasonFinale: true,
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

  it('counts both ends of a range', () => {
    expect(calendarRangeDays(december)).toBe(31)
    expect(calendarRangeDays({ from: '2026-12-31', to: '2026-12-31' })).toBe(1)
    expect(calendarRangeDays({ from: '2027-03-01', to: '2027-03-31' })).toBe(31)
  })
})
