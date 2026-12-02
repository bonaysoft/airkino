import { describe, expect, it } from 'vitest'
import {
  type EpisodePlayRow,
  isResumable,
  planMarkPlayed,
  planProgress,
  reconcileWatched,
  seriesPlayedMark,
  seriesUpNext,
  TICKS_PER_SECOND,
} from './play-state'

const minutes = (value: number) => value * 60 * TICKS_PER_SECOND
const RUNTIME = minutes(100)

describe('play state rules', () => {
  it('counts a title watched past nine tenths, and starts a finished one over [spec: playback/progress-rules]', () => {
    expect(planProgress(null, { positionTicks: minutes(40), runtimeTicks: RUNTIME, stopped: false })).toEqual({
      positionTicks: minutes(40),
      isPlayed: false,
      playCount: 0,
    })
    // Reaching the end while playing marks it played and keeps the place.
    expect(planProgress(null, { positionTicks: minutes(95), runtimeTicks: RUNTIME, stopped: false })).toEqual({
      positionTicks: minutes(95),
      isPlayed: true,
      playCount: 1,
    })
    // Stopping there counts one more play and starts over next time.
    expect(
      planProgress(
        { positionTicks: minutes(95), isPlayed: true, playCount: 1 },
        { positionTicks: minutes(96), runtimeTicks: RUNTIME, stopped: true },
      ),
    ).toEqual({ positionTicks: 0, isPlayed: true, playCount: 2 })
    // Without a known length nothing is marked played; negative positions are clamped.
    expect(planProgress(null, { positionTicks: -5, runtimeTicks: 0, stopped: true })).toEqual({
      positionTicks: 0,
      isPlayed: false,
      playCount: 0,
    })
  })

  it('marks played and unplayed as Jellyfin does [spec: playback/progress-rules]', () => {
    expect(planMarkPlayed(null, true)).toEqual({ positionTicks: 0, isPlayed: true, playCount: 1 })
    expect(planMarkPlayed({ positionTicks: 9, isPlayed: true, playCount: 3 }, true)).toMatchObject({ playCount: 4 })
    expect(planMarkPlayed({ positionTicks: 9, isPlayed: true, playCount: 3 }, false)).toEqual({
      positionTicks: 0,
      isPlayed: false,
      playCount: 3,
    })
    expect(planMarkPlayed(null, false)).toEqual({ positionTicks: 0, isPlayed: false, playCount: 0 })
  })

  it('counts a series watched when it is marked or every episode is played [spec: playback/progress-rules]', () => {
    const series = { played: false, updatedAt: '2026-12-01T00:00:00Z' }
    const played = (at: string) => ({ played: true, updatedAt: at })
    expect(seriesPlayedMark(null, [], 0)).toBeNull()
    expect(seriesPlayedMark(series, [played('2026-12-02T00:00:00Z')], 2)).toBe(series)
    expect(seriesPlayedMark(null, [played('2026-12-02T00:00:00Z'), played('2026-12-03T00:00:00Z')], 2)).toEqual({
      played: true,
      updatedAt: '2026-12-03T00:00:00Z',
    })
    // A series unmarked after its last episode was played stays unmarked.
    const unmarked = { played: false, updatedAt: '2026-12-04T00:00:00Z' }
    expect(seriesPlayedMark(unmarked, [played('2026-12-02T00:00:00Z')], 1)).toBe(unmarked)
  })

  it('lets the newer of the library mark and the play state win [spec: playback/watched-reconcile]', () => {
    const at = (day: number) => `2026-12-0${day}T00:00:00.000Z`
    expect(reconcileWatched(null, null)).toBeNull()
    expect(reconcileWatched(null, { played: true, updatedAt: at(2) })).toBe('watch')
    expect(reconcileWatched(null, { played: false, updatedAt: at(2) })).toBeNull()
    // The library changed last: its mark was already written to the play state.
    expect(reconcileWatched({ watchedAt: null, updatedAt: at(3) }, { played: true, updatedAt: at(2) })).toBeNull()
    expect(reconcileWatched({ watchedAt: null, updatedAt: at(1) }, { played: true, updatedAt: at(2) })).toBe('watch')
    expect(reconcileWatched({ watchedAt: at(1), updatedAt: at(1) }, { played: false, updatedAt: at(2) })).toBe(
      'unwatch',
    )
    expect(reconcileWatched({ watchedAt: at(1), updatedAt: at(1) }, { played: true, updatedAt: at(2) })).toBeNull()
  })
})

describe('resumable places', () => {
  it('resumes a started title short of the watched share', () => {
    expect(isResumable({ positionTicks: minutes(46), isPlayed: false }, RUNTIME)).toBe(true)
    // Without a known length, any place past the first half minute counts.
    expect(isResumable({ positionTicks: minutes(46), isPlayed: false }, null)).toBe(true)
  })

  it('leaves out a finished title, one barely started, and one past nine tenths', () => {
    expect(isResumable({ positionTicks: minutes(46), isPlayed: true }, RUNTIME)).toBe(false)
    expect(isResumable({ positionTicks: 29 * TICKS_PER_SECOND, isPlayed: false }, RUNTIME)).toBe(false)
    expect(isResumable({ positionTicks: minutes(90), isPlayed: false }, RUNTIME)).toBe(false)
  })
})

describe('the episode a series goes on with', () => {
  const row = (
    seasonNumber: number,
    episodeNumber: number,
    state: { positionTicks?: number; isPlayed?: boolean; updatedAt: string } | null = null,
  ): EpisodePlayRow => ({
    seasonNumber,
    episodeNumber,
    state: state ? { positionTicks: 0, isPlayed: false, ...state } : null,
  })

  it('goes on with the unfinished episode, else the first unwatched one after the last played [spec: series/up-next]', () => {
    // Stopped part way through the last one played.
    expect(
      seriesUpNext([
        row(1, 1, { isPlayed: true, updatedAt: '2026-12-01' }),
        row(1, 2, { positionTicks: minutes(20), updatedAt: '2026-12-02' }),
        row(1, 3),
      ]),
    ).toEqual({ seasonNumber: 1, episodeNumber: 2 })
    // Finished the last one played: the next unwatched one, across seasons and in order.
    expect(
      seriesUpNext([
        row(2, 2),
        row(1, 9, { isPlayed: true, updatedAt: '2026-12-03' }),
        row(2, 1, { isPlayed: true, updatedAt: '2026-11-01' }),
        row(1, 2, { positionTicks: minutes(20), updatedAt: '2026-12-02' }),
        row(0, 1),
      ]),
    ).toEqual({ seasonNumber: 2, episodeNumber: 2 })
    // Nothing played, a started-at-zero row, or nothing after the finale.
    expect(seriesUpNext([row(1, 1), row(1, 2)])).toBeNull()
    expect(seriesUpNext([row(1, 1, { updatedAt: '2026-12-01' }), row(1, 2)])).toEqual({
      seasonNumber: 1,
      episodeNumber: 2,
    })
    expect(seriesUpNext([row(1, 1), row(1, 2, { isPlayed: true, updatedAt: '2026-12-01' })])).toBeNull()
    // Specials follow specials only.
    expect(seriesUpNext([row(0, 1, { isPlayed: true, updatedAt: '2026-12-01' }), row(0, 2), row(1, 1)])).toEqual({
      seasonNumber: 0,
      episodeNumber: 2,
    })
  })
})
