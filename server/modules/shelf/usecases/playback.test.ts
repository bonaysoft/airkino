import { type MediaSegment, movieKey, seriesKey } from '@server/modules/library'
import { createMemorySiteSettings } from '@server/modules/platform'
import { testMediaKinds } from '@server/test-support/media-kinds'
import { catalogItemId, memoryCatalog } from '@server/test-support/memory-music'
import { describe, expect, it, vi } from 'vitest'
import { TICKS_PER_SECOND } from '../domain/play-state'
import type { PlayCatalogEpisode, PlayCatalogItem, PlayStateRecord } from '../ports'
import type { ShelfDeps as Deps } from './deps'
import { setWatchedState } from './member-state'
import { getPlayback, getSeriesPlayback, reportPlayback } from './playback'

const MINUTE = 60 * TICKS_PER_SECOND
const FILM = { kind: 'movie', tmdbId: 550 } as const

/** Fake ports holding one person's play state over the catalog, as the D1 adapters would. */
function fakeDeps(options: {
  item?: PlayCatalogItem | null
  titleItems?: string[]
  episodes?: PlayCatalogEpisode[]
  segments?: MediaSegment[] | Error
}) {
  const states = new Map<string, PlayStateRecord>()
  // The catalog knows every title, so a watched mark reads no card.
  const { catalog } = memoryCatalog()
  catalog.knows = async () => true
  const deps = {
    libraryCatalog: catalog,
    siteSettings: createMemorySiteSettings(),
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tmdb', providers: async () => ['tmdb'] },
    memberStateRepo: {
      marksOf: async (_userId: string, ids: readonly string[]) =>
        new Map(
          ids.flatMap((id) => {
            const state = states.get(id)
            return state
              ? [
                  [
                    id,
                    { favoritedAt: null, playedAt: state.isPlayed ? Date.parse(state.updatedAt) : null, updatedAt: 0 },
                  ],
                ]
              : []
          }),
        ),
    },
    playStateRepo: {
      findItem: vi.fn(async () =>
        options.item === undefined ? { id: 'item-1', runtimeTicks: 100 * MINUTE } : options.item,
      ),
      listTitleItemIds: vi.fn(async () => options.titleItems ?? []),
      listSeriesEpisodes: vi.fn(async () => options.episodes ?? []),
      listStates: vi.fn(async (_userId: string, ids: readonly string[]) =>
        ids.flatMap((id) => (states.has(id) ? [states.get(id) as PlayStateRecord] : [])),
      ),
      saveStates: vi.fn(async (_userId: string, rows: readonly PlayStateRecord[]) => {
        for (const row of rows) states.set(row.itemId, row)
      }),
    },
    mediaSegments: {
      forItem: vi.fn(async () => {
        if (options.segments instanceof Error) throw options.segments
        return options.segments ?? []
      }),
    },
  }
  return { deps: { ...deps, mediaKinds: testMediaKinds } as never as Deps, states, ports: deps }
}

describe('web playback', () => {
  it('reads the place and markers from the shared play state [spec: playback/resume]', async () => {
    const { deps, states } = fakeDeps({
      segments: [
        { type: 'intro', startTicks: 30 * TICKS_PER_SECOND, endTicks: 90 * TICKS_PER_SECOND },
        { type: 'credits', startTicks: 95 * MINUTE, endTicks: 100 * MINUTE },
      ],
    })
    states.set('item-1', {
      itemId: 'item-1',
      positionTicks: 46 * MINUTE,
      isPlayed: false,
      playCount: 0,
      lastPlayedAt: null,
      updatedAt: '2026-12-01T00:00:00Z',
    })

    await expect(getPlayback(deps, 'user-1', FILM)).resolves.toEqual({
      positionSeconds: 46 * 60,
      durationSeconds: 100 * 60,
      played: false,
      tracked: true,
      intro: { start: 30, end: 90 },
      credits: { start: 95 * 60, end: 100 * 60 },
    })
  })

  it('answers untracked for a title the media server does not hold, and survives failing markers', async () => {
    await expect(getPlayback(fakeDeps({ item: null }).deps, 'user-1', FILM)).resolves.toMatchObject({
      tracked: false,
      positionSeconds: 0,
    })
    const { deps } = fakeDeps({ item: { id: 'item-1', runtimeTicks: null }, segments: new Error('IntroDB down') })
    await expect(getPlayback(deps, 'user-1', FILM)).resolves.toEqual({
      positionSeconds: 0,
      durationSeconds: null,
      played: false,
      tracked: true,
      intro: null,
      credits: null,
    })
  })

  it("reads a person's place across a series and the episode it goes on with", async () => {
    const episode = (id: string, seasonNumber: number, episodeNumber: number, runtimeTicks: number | null) => ({
      id,
      seasonNumber,
      episodeNumber,
      runtimeTicks,
    })
    const { deps, states } = fakeDeps({
      episodes: [
        episode('e3', 1, 3, null),
        episode('e1', 1, 1, 50 * MINUTE),
        episode('e2', 1, 2, 50 * MINUTE),
        episode('e4', 1, 4, 50 * MINUTE),
      ],
    })
    const state = (itemId: string, positionTicks: number, isPlayed: boolean, updatedAt: string) =>
      states.set(itemId, {
        itemId,
        positionTicks,
        isPlayed,
        playCount: isPlayed ? 1 : 0,
        lastPlayedAt: null,
        updatedAt,
      })
    state('e2', 0, true, '2026-12-01T00:00:00Z')
    state('e1', 0, true, '2026-11-30T00:00:00Z')
    state('e3', 23 * MINUTE, false, '2026-12-02T00:00:00Z')
    // Marked unwatched again: no place, so not listed.
    state('e4', 0, false, '2026-11-01T00:00:00Z')

    await expect(getSeriesPlayback(deps, 'user-1', 95396)).resolves.toEqual({
      episodes: [
        { seasonNumber: 1, episodeNumber: 1, positionSeconds: 0, durationSeconds: 50 * 60, played: true },
        { seasonNumber: 1, episodeNumber: 2, positionSeconds: 0, durationSeconds: 50 * 60, played: true },
        { seasonNumber: 1, episodeNumber: 3, positionSeconds: 23 * 60, durationSeconds: null, played: false },
      ],
      upNext: { seasonNumber: 1, episodeNumber: 3 },
    })
    await expect(getSeriesPlayback(fakeDeps({}).deps, 'user-1', 95396)).resolves.toEqual({
      episodes: [],
      upNext: null,
    })
  })

  it('saves where the web player is, and marks the film watched past nine tenths [spec: playback/progress-rules]', async () => {
    const { deps, states } = fakeDeps({})

    await expect(
      reportPlayback(deps, 'user-1', FILM, { positionSeconds: 40 * 60, durationSeconds: null, stopped: false }),
    ).resolves.toEqual({ tracked: true, played: false })
    expect(states.get('item-1')).toMatchObject({ positionTicks: 40 * MINUTE, isPlayed: false })

    await expect(
      reportPlayback(deps, 'user-1', FILM, { positionSeconds: 95 * 60, durationSeconds: null, stopped: true }),
    ).resolves.toEqual({ tracked: true, played: true })
    // Played on the item is the watched mark itself: nothing else is written.
    expect(states.get('item-1')).toMatchObject({ positionTicks: 0, isPlayed: true, playCount: 1 })
  })

  it("uses the player's measured length when the catalogue has none, and keeps nothing for an uncatalogued title", async () => {
    const { deps, states } = fakeDeps({ item: { id: 'item-1', runtimeTicks: null } })
    await reportPlayback(deps, 'user-1', FILM, { positionSeconds: 58, durationSeconds: 60, stopped: false })
    expect(states.get('item-1')).toMatchObject({ isPlayed: true })

    const untracked = fakeDeps({ item: null })
    await expect(
      reportPlayback(untracked.deps, 'user-1', FILM, { positionSeconds: 10, durationSeconds: 0, stopped: false }),
    ).resolves.toEqual({ tracked: false, played: false })
    expect(untracked.ports.playStateRepo.saveStates).not.toHaveBeenCalled()
  })
})

describe('watched is one mark', () => {
  it('writes a web watched mark to the film, or the series and its episodes [spec: playback/watched-sync]', async () => {
    const series = catalogItemId(seriesKey(1399))
    const { deps, states } = fakeDeps({ titleItems: [series, 'ep-1', 'ep-2'] })
    states.set('ep-2', {
      itemId: 'ep-2',
      positionTicks: 5,
      isPlayed: false,
      playCount: 2,
      lastPlayedAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    })

    const marked = await setWatchedState(deps, 'user-1', { kind: 'tv', id: 1399 }, true)
    expect([...states.values()].map((state) => [state.itemId, state.isPlayed, state.playCount])).toEqual([
      ['ep-2', true, 3],
      [series, true, 1],
      ['ep-1', true, 1],
    ])
    expect(marked?.watchedAt).not.toBeNull()

    // Unmarking clears what was marked, and leaves the rest alone.
    states.delete('ep-1')
    await setWatchedState(deps, 'user-1', { kind: 'tv', id: 1399 }, false)
    expect(states.get('ep-2')).toMatchObject({ isPlayed: false, lastPlayedAt: expect.any(String) })
    expect(states.has('ep-1')).toBe(false)
  })

  it('marks a film the library does not hold watched on its item, which Jellyfin clients are not shown', async () => {
    const { deps, states } = fakeDeps({ titleItems: [] })
    await setWatchedState(deps, 'user-1', { kind: 'movie', id: 27205 }, true)
    expect(states.get(catalogItemId(movieKey(27205)))).toMatchObject({ isPlayed: true, playCount: 1 })
  })
})
