import type {
  EpisodePlayback,
  MediaFileTech,
  MediaSeasonSummary,
  MediaVersion,
  SeasonAvailability,
  TitleAvailability,
} from '@shared/types'
import { describe, expect, it } from 'vitest'
import {
  episodePlayback,
  episodeStatus,
  firstHeldSeason,
  firstPlayableEpisode,
  followedRequests,
  hasAired,
  isAiring,
  latestAiredSeason,
  localToday,
  openSeasonRequest,
  orderedSeasons,
  seasonSummary,
  seriesStart,
  watchEpisodePath,
} from './series'

const today = '2026-12-02'
const plays = () => true
const mp4: MediaFileTech = {
  container: 'mp4',
  videoCodec: 'h264',
  audioCodec: 'aac',
  audioChannels: null,
  hdr: null,
  bitDepth: null,
}

describe('series helpers', () => {
  it('knows an airing series by its TMDB status', () => {
    expect(isAiring({ status: 'Returning Series' })).toBe(true)
    expect(isAiring({ status: 'In Production' })).toBe(true)
    expect(isAiring({ status: 'Ended' })).toBe(false)
    expect(isAiring({ status: null })).toBe(false)
  })

  it('reads dates as the reader sees them', () => {
    expect(localToday(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(hasAired('2026-12-02', today)).toBe(true)
    expect(hasAired('2026-12-03', today)).toBe(false)
    expect(hasAired(null, today)).toBe(false)
    expect(hasAired('', today)).toBe(false)
  })

  it('orders seasons with specials last and finds the newest aired one', () => {
    const seasons = [season(0, '2020-01-01'), season(2, '2024-01-01'), season(1, '2022-01-01'), season(3, '2027-01-01')]
    expect(orderedSeasons(seasons).map((item) => item.seasonNumber)).toEqual([1, 2, 3, 0])
    expect(latestAiredSeason(seasons, today)).toBe(2)
    expect(latestAiredSeason([season(1, null)], today)).toBeNull()
  })

  it('sums a season up for its tab [spec: series/seasons]', () => {
    const availability = title({
      seasons: [
        { seasonNumber: 1, episodeCount: 9 },
        { seasonNumber: 2, episodeCount: 6 },
      ],
    })
    expect(seasonSummary(season(1, '2022-02-18', 9), availability, today)).toEqual({ kind: 'all', total: 9 })
    expect(seasonSummary(season(2, '2025-01-17', 10), availability, today)).toEqual({
      kind: 'some',
      total: 10,
      held: 6,
    })
    expect(seasonSummary(season(3, null, null), availability, today)).toEqual({ kind: 'notAired' })
    expect(seasonSummary(season(4, '2026-01-01', 8), availability, today)).toEqual({ kind: 'count', total: 8 })
    expect(seasonSummary(season(5, '2026-01-01', null), undefined, today)).toEqual({ kind: 'count', total: null })
    // A season the catalogue has no count for is summed up by what the library holds.
    expect(
      seasonSummary(season(6, '2026-01-01', null), title({ seasons: [{ seasonNumber: 6, episodeCount: 3 }] }), today),
    ).toEqual({ kind: 'some', total: 3, held: 3 })
  })

  it('finds open and followed requests', () => {
    const availability = title({
      requests: [
        { id: 'r-1', status: 'approved', seasonNumber: 1, rejectionReason: null, follow: true },
        { id: 'r-2', status: 'rejected', seasonNumber: 2, rejectionReason: 'no', follow: true },
        { id: 'r-3', status: 'completed', seasonNumber: 3, rejectionReason: null, follow: false },
      ],
    })
    expect(openSeasonRequest(availability, 1)?.id).toBe('r-1')
    expect(openSeasonRequest(availability, 2)).toBeNull()
    expect(openSeasonRequest(availability, 3)).toBeNull()
    expect(openSeasonRequest(undefined, 1)).toBeNull()
    expect(followedRequests(availability).map((request) => request.id)).toEqual(['r-1'])
    expect(followedRequests(undefined)).toEqual([])
  })

  it('gives every episode its own state [spec: series/episode-states]', () => {
    const v = version('f-1')
    const data = seasonAvailability({
      episodes: [
        { episodeNumber: 1, state: 'available', versions: [v, version('f-2')], download: null },
        {
          episodeNumber: 2,
          state: 'downloading',
          versions: [],
          download: { downloadId: 'dl-1', fileIdx: 3, playable: true, links: { stream: '/stream/3' } },
        },
        {
          episodeNumber: 3,
          state: 'downloading',
          versions: [],
          download: { downloadId: 'dl-1', fileIdx: 4, playable: false, links: null },
        },
      ],
      downloads: [download('dl-1', 0.4)],
      otherEpisodes: 'requested',
      request: { id: 'r-1', status: 'approved', seasonNumber: 1, rejectionReason: null, follow: false },
    })
    expect(episodeStatus(episode(1), data, today, undefined, plays)).toEqual({
      kind: 'play',
      version: v,
      versionCount: 2,
    })
    expect(episodeStatus(episode(1), data, today, undefined, () => false)).toEqual({
      kind: 'playExternal',
      version: v,
      versionCount: 2,
    })
    expect(episodeStatus(episode(2), data, today)).toEqual({ kind: 'playNow', stream: '/stream/3', progress: 0.4 })
    expect(episodeStatus(episode(3), data, today)).toEqual({ kind: 'downloading', progress: 0.4 })
    expect(episodeStatus(episode(4), data, today)).toEqual({ kind: 'queued' })
    expect(episodeStatus(episode(5, '2027-01-01'), data, today)).toEqual({ kind: 'notAired', airDate: '2027-01-01' })

    const pending = {
      ...data,
      request: { ...(data.request as NonNullable<SeasonAvailability['request']>), status: 'pending' as const },
    }
    expect(episodeStatus(episode(4), pending, today)).toEqual({ kind: 'awaitingApproval' })
    expect(episodeStatus(episode(4), undefined, today)).toEqual({ kind: 'none' })

    // A season pack still being placed: every other episode is downloading, unplayable for now.
    const pack = seasonAvailability({ otherEpisodes: 'downloading', downloads: [] })
    expect(episodeStatus(episode(7), pack, today)).toEqual({ kind: 'downloading', progress: null })
  })

  it('puts Watched and Resume before the library state [spec: series/resume]', () => {
    const v = version('f-1')
    const data = seasonAvailability({
      episodes: [
        { episodeNumber: 1, state: 'available', versions: [v], download: null },
        { episodeNumber: 2, state: 'available', versions: [v], download: null },
      ],
    })
    const place = (episodeNumber: number, positionSeconds: number, played = false): EpisodePlayback => ({
      seasonNumber: 1,
      episodeNumber,
      positionSeconds,
      durationSeconds: 50 * 60,
      played,
    })
    expect(episodeStatus(episode(1), data, today, place(1, 0, true))).toEqual({ kind: 'watched', version: v })
    expect(episodeStatus(episode(9), data, today, place(9, 0, true))).toEqual({ kind: 'watched', version: null })
    expect(episodeStatus(episode(2), data, today, place(2, 27 * 60))).toEqual({
      kind: 'resume',
      version: v,
      positionSeconds: 27 * 60,
      durationSeconds: 50 * 60,
    })
    // A few seconds in is not worth resuming.
    expect(episodeStatus(episode(2), data, today, place(2, 10), plays)).toMatchObject({ kind: 'play' })
    expect(episodePlayback([place(1, 0, true), place(2, 60)], 1, 2)).toEqual(place(2, 60))
    expect(episodePlayback(undefined, 1, 2)).toBeUndefined()
  })

  it('starts Play where the member goes on, else at the first episode in the library [spec: series/resume]', () => {
    const v = version('f-1')
    const s1 = seasonAvailability({
      episodes: [{ episodeNumber: 1, state: 'available', versions: [v], download: null }],
    })
    const s2 = seasonAvailability({
      seasonNumber: 2,
      episodes: [
        { episodeNumber: 3, state: 'available', versions: [v], download: null },
        { episodeNumber: 4, state: 'downloading', versions: [], download: null },
      ],
    })
    const first = { firstSeasonNumber: 1, firstSeason: s1 }
    expect(seriesStart({ upNext: { seasonNumber: 2, episodeNumber: 3 }, upNextSeason: s2, ...first })).toEqual({
      seasonNumber: 2,
      episodeNumber: 3,
      version: v,
      resume: true,
    })
    // Going on with an episode the library does not hold yet: Play starts the series instead.
    expect(seriesStart({ upNext: { seasonNumber: 2, episodeNumber: 4 }, upNextSeason: s2, ...first })).toEqual({
      seasonNumber: 1,
      episodeNumber: 1,
      version: v,
      resume: false,
    })
    expect(seriesStart({ upNext: null, upNextSeason: undefined, ...first })).toMatchObject({ resume: false })
    expect(
      seriesStart({ upNext: null, upNextSeason: undefined, firstSeasonNumber: null, firstSeason: undefined }),
    ).toBeNull()
  })

  it('finds the episode Play starts with', () => {
    const v = version('f-1')
    expect(
      firstPlayableEpisode(
        seasonAvailability({
          episodes: [
            { episodeNumber: 1, state: 'downloading', versions: [], download: null },
            { episodeNumber: 2, state: 'available', versions: [v], download: null },
          ],
        }),
      ),
    ).toEqual({ episodeNumber: 2, version: v })
    expect(firstPlayableEpisode(undefined)).toBeNull()
    expect(
      firstHeldSeason(
        title({
          seasons: [
            { seasonNumber: 0, episodeCount: 1 },
            { seasonNumber: 3, episodeCount: 2 },
            { seasonNumber: 2, episodeCount: 1 },
          ],
        }),
      ),
    ).toBe(2)
    expect(firstHeldSeason(title({ seasons: [{ seasonNumber: 0, episodeCount: 1 }] }))).toBe(0)
    expect(firstHeldSeason(undefined)).toBeNull()
  })

  it('builds the episode player address', () => {
    expect(watchEpisodePath(95396, 1, 3)).toBe('/watch/tv/95396/1/3')
    expect(watchEpisodePath(95396, 1, 3, 'f 1')).toBe('/watch/tv/95396/1/3?file=f%201')
  })
})

function season(seasonNumber: number, airDate: string | null, episodeCount: number | null = 10): MediaSeasonSummary {
  return {
    id: seasonNumber,
    seasonNumber,
    title: `Season ${seasonNumber}`,
    overview: '',
    posterUrl: null,
    airDate,
    episodeCount,
    rating: null,
  }
}

function episode(episodeNumber: number, airDate: string | null = '2025-01-01') {
  return { episodeNumber, airDate }
}

function title(overrides: Partial<TitleAvailability>): TitleAvailability {
  return {
    mediaKey: 'tmdb:tv:95396',
    kind: 'tv',
    state: 'none',
    versions: [],
    seasons: [],
    downloads: [],
    requests: [],
    ...overrides,
  }
}

function seasonAvailability(overrides: Partial<SeasonAvailability>): SeasonAvailability {
  return {
    mediaKey: 'tmdb:tv:95396',
    seasonNumber: 1,
    state: 'none',
    episodes: [],
    otherEpisodes: 'none',
    unplacedFiles: [],
    downloads: [],
    request: null,
    ...overrides,
  }
}

function version(id: string): MediaVersion {
  return {
    id,
    fileName: `${id}.mp4`,
    sizeBytes: 1,
    quality: { resolution: '1080p', source: 'webdl' },
    tech: mp4,
    seasonNumber: 1,
    episodeNumber: 1,
    locations: [],
    links: { stream: `/api/media-files/${id}/stream` },
  }
}

function download(id: string, progress: number) {
  return {
    id,
    status: 'running' as const,
    stage: 'downloading' as const,
    downloadedBytes: 4,
    totalBytes: 10,
    progress,
    playable: true,
    links: { files: `/api/downloads/${id}/files` },
  }
}
