import type { CalendarItemRecord } from '@server/modules/library/ports'
import type { MarkedWork } from '@server/modules/shelf'
import { describe, expect, it, vi } from 'vitest'
import { listCalendarEntries } from './calendar'
import type { Deps } from './deps'

const december = { from: '2026-12-01', to: '2026-12-31' }

function marked(itemId: string, type: 'Movie' | 'Series', tmdbId: number): MarkedWork {
  return {
    itemId,
    type,
    mediaKey: `tmdb:${type === 'Movie' ? 'movie' : 'tv'}:${tmdbId}`,
    title: itemId,
    year: null,
    posterPath: null,
    tmdbId,
    creators: [],
    details: {},
    communityRating: null,
    held: false,
    favoritedAt: 1,
    playedAt: null,
    updatedAt: 1,
  }
}

function film(
  titleItemId: string,
  tmdbId: number,
  date: string,
  held = false,
  release: CalendarItemRecord['release'] = 'theatrical',
): CalendarItemRecord {
  return {
    titleItemId,
    kind: 'movie',
    tmdbId,
    title: 'Film',
    posterPath: '/film.jpg',
    genres: [],
    date,
    seasonNumber: null,
    episodeNumber: null,
    episodeTitle: null,
    airTime: null,
    release,
    seasonFinale: false,
    held,
  }
}

function episode(
  titleItemId: string,
  tmdbId: number,
  date: string,
  number: number,
  overrides: Partial<CalendarItemRecord> = {},
): CalendarItemRecord {
  return {
    titleItemId,
    kind: 'tv',
    tmdbId,
    title: 'Show',
    posterPath: null,
    genres: ['Drama'],
    date,
    seasonNumber: 1,
    episodeNumber: number,
    episodeTitle: `Episode title ${number}`,
    airTime: null,
    release: null,
    seasonFinale: false,
    held: false,
    ...overrides,
  }
}

function depsWith(input: { marked?: MarkedWork[]; following?: string[]; records?: CalendarItemRecord[] }) {
  const calendar = vi.fn(async () => input.records ?? [])
  const mediaProvider = { schedule: vi.fn(), details: vi.fn(), summary: vi.fn() }
  const deps = {
    memberStateRepo: { listMarked: async () => ({ rows: input.marked ?? [], total: 0 }) },
    subscriptionsRepo: {
      listForUser: async () => (input.following ?? []).map((sourceKey) => ({ sourceKey, source: 'series' })),
    },
    libraryCatalog: {
      find: async (key: { externalId: string }) => `series-${key.externalId}`,
    },
    itemCards: { calendar },
    mediaProvider,
  } as unknown as Deps
  return { deps, calendar, mediaProvider }
}

describe('calendar entries', () => {
  it('needs nothing for a member who marked and follows no film or series', async () => {
    const { deps, calendar } = depsWith({})
    await expect(listCalendarEntries(deps, 'user-1', december)).resolves.toEqual([])
    expect(calendar).not.toHaveBeenCalled()
  })

  it('marks what the library holds, and what a follow will fetch once it airs [spec: calendar/status]', async () => {
    const { deps, calendar, mediaProvider } = depsWith({
      marked: [marked('film-2', 'Movie', 2), marked('series-7', 'Series', 7)],
      following: ['tmdb:tv:1', 'isbn:book:1'],
      records: [
        film('film-2', 2, '2026-12-02', true),
        episode('series-1', 1, '2026-12-02', 1, { held: true }),
        episode('series-1', 1, '2026-12-09', 2),
        episode('series-7', 7, '2026-12-03', 4),
      ],
    })

    const entries = await listCalendarEntries(deps, 'user-1', december)

    expect(calendar).toHaveBeenCalledWith({
      movieItemIds: ['film-2'],
      seriesItemIds: ['series-7', 'series-1'],
      ...december,
    })
    expect(entries.map(({ id, status }) => [id, status])).toEqual([
      ['tmdb:movie:2:theatrical', 'available'],
      ['tmdb:tv:1:s1e1', 'available'],
      ['tmdb:tv:7:s1e4', 'saved'],
      ['tmdb:tv:1:s1e2', 'following'],
    ])
    expect(entries[0]).toMatchObject({ posterUrl: 'https://image.tmdb.org/t/p/w342/film.jpg', kind: 'movie' })
    expect(entries[3]).toMatchObject({ episodeTitle: 'Episode title 2', kind: 'series' })
    // The calendar reads only what the instance keeps.
    expect(mediaProvider.schedule).not.toHaveBeenCalled()
    expect(mediaProvider.details).not.toHaveBeenCalled()
  })

  it('shows an animated series as animation', async () => {
    const { deps } = depsWith({
      marked: [marked('series-9', 'Series', 9)],
      records: [episode('series-9', 9, '2026-12-05', 1, { genres: ['Animation'] })],
    })
    const [entry] = await listCalendarEntries(deps, 'user-1', december)
    expect(entry).toMatchObject({ kind: 'animation' })
  })

  it('shows the time an episode airs when TVmaze gave it, and the day alone otherwise [spec: calendar/air-time-unknown, calendar/air-time-cached]', async () => {
    const { deps } = depsWith({
      following: ['tmdb:tv:1'],
      records: [
        episode('series-1', 1, '2026-12-02', 1, { airTime: '2026-12-02T01:00:00.000Z' }),
        episode('series-1', 1, '2026-12-09', 2),
      ],
    })
    expect(
      (await listCalendarEntries(deps, 'user-1', december)).map((entry) =>
        entry.type === 'episode' ? entry.airTime : undefined,
      ),
    ).toEqual(['2026-12-02T01:00:00.000Z', null])
  })
})
