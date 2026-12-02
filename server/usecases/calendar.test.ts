import type { MediaSchedule } from '@server/domain/calendar'
import type { CalendarRange, MediaKind } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { listCalendarEntries } from './calendar'
import type { Deps } from './deps'
import type { LibraryRecord, MediaFileRecord, RequestRecord } from './ports'

const december = { from: '2026-12-01', to: '2026-12-31' }

describe('calendar entries', () => {
  it('reads each film and series in the library once, with the active source and range', async () => {
    const { deps, calls } = depsWith(
      [
        record('tmdb:tv:1', 'tv', 1),
        record('tmdb:movie:2', 'movie', 2),
        record('isbn:book:9780140328721', 'book', null),
      ],
      {
        'tv:1': schedule({
          title: 'Show',
          episodes: [episode('2026-12-02', 1, 1), episode('2027-01-02', 1, 2)],
        }),
        'movie:2': schedule({ title: 'Film', releases: [{ date: '2026-12-02', release: 'theatrical' }] }),
      },
    )

    const entries = await listCalendarEntries(deps, 'user-1', { ...december, language: 'en-US' })

    expect(entries.map((entry) => entry.id)).toEqual(['tmdb:movie:2:theatrical', 'tmdb:tv:1:s1e1'])
    expect(calls).toEqual([
      { userId: 'user-1' },
      { language: 'en-US', kind: 'tv', id: 1, range: december },
      { language: 'en-US', kind: 'movie', id: 2, range: december },
    ])
  })

  it('needs no media source for a library without films or series', async () => {
    const { deps, calls } = depsWith([record('isbn:book:9780140328721', 'book', null)], {})
    await expect(listCalendarEntries(deps, 'user-1', december)).resolves.toEqual([])
    expect(calls).toEqual([{ userId: 'user-1' }])
  })

  it('leaves out a title the provider cannot return and keeps the rest [spec: calendar/unavailable-title]', async () => {
    const { deps } = depsWith([record('tmdb:tv:404', 'tv', 404), record('tmdb:movie:2', 'movie', 2)], {
      'movie:2': schedule({ title: 'Film', releases: [{ date: '2026-12-02', release: 'theatrical' }] }),
    })

    const entries = await listCalendarEntries(deps, 'user-1', december)

    expect(entries.map((entry) => entry.id)).toEqual(['tmdb:movie:2:theatrical'])
  })

  it('fails when the provider returns none of the titles', async () => {
    const { deps } = depsWith([record('tmdb:tv:404', 'tv', 404)], {})
    await expect(listCalendarEntries(deps, 'user-1', december)).rejects.toThrow('No schedule for tv:404')
  })

  it('adds followed series and marks what the library holds [spec: calendar/status]', async () => {
    const { deps } = depsWith(
      [record('tmdb:movie:2', 'movie', 2), { ...record('tmdb:movie:5', 'movie', 5), savedAt: null }],
      {
        'tv:1': schedule({ title: 'Show', episodes: [episode('2026-12-02', 1, 1), episode('2026-12-09', 1, 2)] }),
        'movie:2': schedule({ title: 'Film', releases: [{ date: '2026-12-02', release: 'digital' }] }),
        'movie:5': schedule({ title: 'Unsaved', releases: [{ date: '2026-12-02', release: 'digital' }] }),
      },
      {
        following: [{ mediaKey: 'tmdb:tv:1', seasonNumber: 1 }, { mediaKey: 'isbn:book:1' }],
        files: [
          { tmdbId: 1, seasonNumber: 1, episodeNumber: 1 },
          { tmdbId: 2, seasonNumber: null, episodeNumber: null },
        ],
      },
    )

    const entries = await listCalendarEntries(deps, 'user-1', december)

    expect(entries.map((entry) => [entry.id, entry.status])).toEqual([
      ['tmdb:movie:2:digital', 'available'],
      ['tmdb:tv:1:s1e1', 'available'],
      ['tmdb:tv:1:s1e2', 'following'],
    ])
  })

  it('rejects a film or series row without its TMDB id', async () => {
    const { deps } = depsWith([record('tmdb:tv:3', 'tv', null)], {})
    await expect(listCalendarEntries(deps, 'user-1', december)).rejects.toThrow('missing tmdb_id')
  })
})

function record(mediaKey: string, kind: LibraryRecord['kind'], tmdbId: number | null): LibraryRecord {
  return {
    id: `row-${mediaKey}`,
    userId: 'user-1',
    mediaKey,
    kind,
    tmdbId,
    savedAt: '2026-11-01T00:00:00.000Z',
    watchedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  }
}

function schedule(input: Partial<MediaSchedule> & { title: string }): MediaSchedule {
  return { posterUrl: null, animation: false, releases: [], episodes: [], ...input }
}

function episode(date: string, seasonNumber: number, episodeNumber: number) {
  return { date, seasonNumber, episodeNumber, episodeTitle: null, seasonFinale: false }
}

function depsWith(
  rows: LibraryRecord[],
  schedules: Record<string, MediaSchedule>,
  extra: { following?: Array<Partial<RequestRecord>>; files?: Array<Partial<MediaFileRecord>> } = {},
) {
  const calls: unknown[] = []
  const deps = {
    libraryRepo: {
      listAll: async (userId: string) => {
        calls.push({ userId })
        return rows
      },
    },
    requestsRepo: {
      list: async (input: { requestedByUserId: string; group: string }) => {
        expect(input).toMatchObject({ requestedByUserId: 'user-1', group: 'following' })
        return { items: extra.following ?? [], total: extra.following?.length ?? 0 }
      },
    },
    mediaFilesRepo: {
      listByTitles: async (mediaType: 'movie' | 'series', tmdbIds: readonly number[]) =>
        (extra.files ?? []).filter(
          (file) => tmdbIds.includes(file.tmdbId as number) && (file.seasonNumber == null) === (mediaType === 'movie'),
        ),
    },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://cloud.airkino.test/tmdb/3', providers: async () => ['tmdb'] },
    mediaProvider: {
      schedule: async (source: { language: string }, kind: MediaKind, id: number, range: CalendarRange) => {
        calls.push({ language: source.language, kind, id, range })
        const value = schedules[`${kind}:${id}`]
        if (!value) throw new Error(`No schedule for ${kind}:${id}`)
        return value
      },
    },
  }
  return { deps: deps as never as Deps, calls }
}
