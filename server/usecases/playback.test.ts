import { TICKS_PER_SECOND } from '@server/domain/play-state'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { setWatchedState, syncWatchedFromPlayback } from './library'
import {
  getPlayback,
  getPlayerPreferences,
  getSeriesPlayback,
  listFileSubtitles,
  readSubtitleAsWebVtt,
  reportPlayback,
  setPlayerPreferences,
} from './playback'
import type {
  LibraryRecord,
  MediaSegment,
  PlayCatalogEpisode,
  PlayCatalogItem,
  PlayStateRecord,
  SubtitleRecord,
  TitlePlayMarks,
} from './ports'
import { ResourceNotFoundError } from './resource-errors'

// Reaching a storage is the api suite's job; here a subtitle's storage access is given.
const storedFilePlayback = vi.hoisted(() => vi.fn())
vi.mock('./media-server', () => ({ storedFilePlayback }))

const MINUTE = 60 * TICKS_PER_SECOND
const FILM = { kind: 'movie', tmdbId: 550 } as const

/** Fake ports holding one person's play state and library, as the D1 adapters would. */
function fakeDeps(options: {
  item?: PlayCatalogItem | null
  titleItems?: string[]
  episodes?: PlayCatalogEpisode[]
  marks?: TitlePlayMarks[]
  segments?: MediaSegment[] | Error
  library?: LibraryRecord[]
}) {
  const states = new Map<string, PlayStateRecord>()
  const library = new Map((options.library ?? []).map((row) => [row.mediaKey, row]))
  const deps = {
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
      listTitleMarks: vi.fn(async () => options.marks ?? []),
    },
    mediaSegments: {
      forItem: vi.fn(async () => {
        if (options.segments instanceof Error) throw options.segments
        return options.segments ?? []
      }),
    },
    libraryRepo: {
      get: async (_userId: string, key: string) => library.get(key) ?? null,
      listAll: async () => [...library.values()],
      insert: async (row: LibraryRecord) => {
        library.set(row.mediaKey, row)
      },
      setStates: async (_userId: string, key: string, patch: Partial<LibraryRecord>) => {
        const row = { ...(library.get(key) as LibraryRecord), ...patch }
        library.set(key, row)
        return row
      },
      delete: async (_userId: string, key: string) => library.delete(key),
    },
  }
  return { deps: deps as never as Deps, states, library, ports: deps }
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
    const { deps, states, library } = fakeDeps({
      marks: [
        {
          kind: 'movie',
          tmdbId: 550,
          mark: { played: true, updatedAt: '2026-12-02T00:00:00Z' },
          episodes: [],
          episodeCount: 0,
        },
      ],
    })

    await expect(
      reportPlayback(deps, 'user-1', FILM, { positionSeconds: 40 * 60, durationSeconds: null, stopped: false }),
    ).resolves.toEqual({ tracked: true, played: false })
    expect(states.get('item-1')).toMatchObject({ positionTicks: 40 * MINUTE, isPlayed: false })
    expect(library.size).toBe(0)

    await expect(
      reportPlayback(deps, 'user-1', FILM, { positionSeconds: 95 * 60, durationSeconds: null, stopped: true }),
    ).resolves.toEqual({ tracked: true, played: true })
    expect(states.get('item-1')).toMatchObject({ positionTicks: 0, isPlayed: true, playCount: 1 })
    expect(library.get('tmdb:movie:550')).toMatchObject({ kind: 'movie', watchedAt: '2026-12-02T00:00:00Z' })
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
    const { deps, states, library } = fakeDeps({ titleItems: ['series-1', 'ep-1', 'ep-2'] })
    states.set('ep-2', {
      itemId: 'ep-2',
      positionTicks: 5,
      isPlayed: false,
      playCount: 2,
      lastPlayedAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    })

    await setWatchedState(deps, 'user-1', { kind: 'tv', id: 1399 }, true)
    expect([...states.values()].map((state) => [state.itemId, state.isPlayed, state.playCount])).toEqual([
      ['ep-2', true, 3],
      ['series-1', true, 1],
      ['ep-1', true, 1],
    ])
    expect(library.get('tmdb:tv:1399')?.watchedAt).not.toBeNull()

    // Unmarking clears what was marked, and leaves the rest alone.
    states.delete('ep-1')
    await setWatchedState(deps, 'user-1', { kind: 'tv', id: 1399 }, false)
    expect(states.get('ep-2')).toMatchObject({ isPlayed: false, lastPlayedAt: expect.any(String) })
    expect(states.has('ep-1')).toBe(false)
  })

  it('leaves the play state alone for a title the media server does not hold', async () => {
    const { deps, ports } = fakeDeps({ titleItems: [] })
    await setWatchedState(deps, 'user-1', { kind: 'movie', id: 27205 }, true)
    expect(ports.playStateRepo.listStates).not.toHaveBeenCalled()
  })

  it('follows what Jellyfin clients finished or unmarked since the library changed [spec: playback/watched-reconcile]', async () => {
    const old = '2026-11-01T00:00:00.000Z'
    const { deps, library } = fakeDeps({
      library: [
        {
          id: 'row-1',
          userId: 'user-1',
          mediaKey: 'tmdb:movie:603',
          kind: 'movie',
          tmdbId: 603,
          savedAt: old,
          watchedAt: old,
          createdAt: old,
          updatedAt: old,
        },
      ],
      marks: [
        {
          kind: 'movie',
          tmdbId: 550,
          mark: { played: true, updatedAt: '2026-12-01T00:00:00Z' },
          episodes: [],
          episodeCount: 0,
        },
        {
          kind: 'movie',
          tmdbId: 603,
          mark: { played: false, updatedAt: '2026-12-01T00:00:00Z' },
          episodes: [],
          episodeCount: 0,
        },
        {
          kind: 'tv',
          tmdbId: 1399,
          mark: null,
          episodes: [{ played: true, updatedAt: '2026-12-01T00:00:00Z' }],
          episodeCount: 1,
        },
        {
          kind: 'movie',
          tmdbId: 680,
          mark: { played: false, updatedAt: '2026-12-01T00:00:00Z' },
          episodes: [],
          episodeCount: 0,
        },
      ],
    })

    await syncWatchedFromPlayback(deps, 'user-1')
    expect(library.get('tmdb:movie:550')).toMatchObject({ watchedAt: '2026-12-01T00:00:00Z' })
    expect(library.has('tmdb:movie:603')).toBe(true)
    expect(library.get('tmdb:movie:603')?.watchedAt).toBeNull()
    expect(library.get('tmdb:tv:1399')).toMatchObject({ kind: 'tv', watchedAt: '2026-12-01T00:00:00Z' })
    expect(library.has('tmdb:movie:680')).toBe(false)
  })
})

describe('stored subtitles', () => {
  const subtitle: SubtitleRecord = {
    id: 'sub-1',
    storageId: 'storage-1',
    remoteId: 'library/Dune.zh.srt',
    fileName: 'Dune.zh.srt',
    language: 'zh',
    displayTitle: '简体中文',
    codec: 'SRT',
    isDefault: true,
    isForced: false,
  }

  it('lists the subtitles stored next to a file that a browser can show [spec: playback/web-player]', async () => {
    const deps = {
      mediaFilesRepo: { get: async () => ({ id: 'file-1', storageId: 'storage-1', objectKey: 'library/Dune.mkv' }) },
      subtitlesRepo: {
        listForVideo: vi.fn(async () => [subtitle, { ...subtitle, id: 'sub-2', codec: 'pgssub' }]),
      },
      fetchedSubtitlesRepo: { listForFile: async () => [] },
    } as never as Deps

    await expect(listFileSubtitles(deps, 'file-1', (id) => `/api/subtitles/${id}/vtt`)).resolves.toEqual([
      {
        id: 'sub-1',
        language: 'zh',
        label: '简体中文',
        format: 'srt',
        isDefault: true,
        isForced: false,
        links: { vtt: '/api/subtitles/sub-1/vtt' },
      },
    ])
    expect(deps.subtitlesRepo.listForVideo).toHaveBeenCalledWith('storage-1', 'library/Dune.mkv')
    await expect(
      listFileSubtitles({ mediaFilesRepo: { get: async () => null } } as never as Deps, 'missing', String),
    ).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('lists the subtitles Airkino fetched, before and after the media server catalogues the file [spec: admin/subtitles-auto-fetch]', async () => {
    const fetched = {
      id: 'fetched-1',
      mediaFileId: 'file-1',
      language: 'zh-Hans' as const,
      bilingual: true,
      origin: 'assrt' as const,
      sourceRef: '1',
      releaseName: null,
      format: 'ass' as const,
      syncScale: null,
      syncOffsetMs: null,
      createdAt: 1,
    }
    const machine = {
      ...fetched,
      id: 'fetched-2',
      bilingual: false,
      origin: 'machine' as const,
      format: 'srt' as const,
    }
    const linked = { ...subtitle, id: 'fetched-1', storageId: 'airkino-subtitles', remoteId: 'fetched-1', codec: 'ass' }
    const deps = (catalogued: SubtitleRecord[]) =>
      ({
        mediaFilesRepo: { get: async () => ({ id: 'file-1', storageId: 'storage-1', objectKey: 'library/Dune.mkv' }) },
        subtitlesRepo: { listForVideo: async () => catalogued },
        fetchedSubtitlesRepo: { listForFile: async () => [fetched, machine] },
      }) as never as Deps

    const before = await listFileSubtitles(deps([]), 'file-1', (id) => `/vtt/${id}`)
    expect(before.map((item) => [item.id, item.language, item.label])).toEqual([
      ['fetched-1', 'chi', '简体中文 / English'],
      ['fetched-2', 'chi', '简体中文（机翻）'],
    ])
    const after = await listFileSubtitles(deps([linked]), 'file-1', (id) => `/vtt/${id}`)
    expect(after.map((item) => item.id)).toEqual(['fetched-1', 'fetched-2'])
  })

  it('reads a fetched subtitle from the database as WebVTT [spec: admin/subtitles-auto-fetch]', async () => {
    const record = { id: 'fetched-1', format: 'srt', content: '1\n00:00:01,000 --> 00:00:02,000\n你好\n' }
    const deps = (catalogued: SubtitleRecord | null) =>
      ({
        subtitlesRepo: { get: async () => catalogued },
        fetchedSubtitlesRepo: { get: async (id: string) => (id === 'fetched-1' ? record : null) },
      }) as never as Deps
    const linked = { ...subtitle, id: 'fetched-1', storageId: 'airkino-subtitles', remoteId: 'fetched-1' }
    await expect(readSubtitleAsWebVtt(deps(linked), 'secret', 'fetched-1')).resolves.toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n你好\n',
    )
    await expect(readSubtitleAsWebVtt(deps(null), 'secret', 'fetched-1')).resolves.toContain('你好')
    await expect(readSubtitleAsWebVtt(deps(null), 'secret', 'other')).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('reads a subtitle from its storage as WebVTT [spec: playback/subtitles-as-webvtt]', async () => {
    const fetched: string[] = []
    const deps = (stored: Response) =>
      ({
        subtitlesRepo: { get: async (id: string) => (id === 'sub-1' ? subtitle : null) },
        fetchedSubtitlesRepo: { get: async () => null },
        storedFileProxy: {
          fetch: async (request: { url: string }) => {
            fetched.push(request.url)
            return stored
          },
        },
      }) as never as Deps

    storedFilePlayback
      .mockResolvedValueOnce({ kind: 'redirect', location: 'https://s3.test/Dune.zh.srt' })
      .mockResolvedValueOnce({ kind: 'proxy', request: { url: 'https://drive.test/sub', headers: {} } })
    await expect(
      readSubtitleAsWebVtt(deps(new Response('1\n00:00:01,000 --> 00:00:02,000\nHi\n')), 'secret', 'sub-1'),
    ).resolves.toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nHi\n')
    await expect(
      readSubtitleAsWebVtt(deps(new Response('gone', { status: 404 })), 'secret', 'sub-1'),
    ).rejects.toBeInstanceOf(ResourceNotFoundError)
    expect(fetched).toEqual(['https://s3.test/Dune.zh.srt', 'https://drive.test/sub'])
    await expect(readSubtitleAsWebVtt(deps(new Response('')), 'secret', 'nope')).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
  })
})

describe('player preference', () => {
  it('defaults to the web player and remembers a choice per person [spec: playback/player-switch]', async () => {
    const saved = new Map<string, { defaultPlayer: 'web' | 'iina' | 'vlc' | 'infuse' }>()
    const deps = {
      playerPreferencesRepo: {
        get: async (userId: string) => saved.get(userId) ?? null,
        set: async (userId: string, preferences: { defaultPlayer: 'infuse' }) => {
          saved.set(userId, preferences)
        },
      },
    } as never as Deps

    await expect(getPlayerPreferences(deps, 'user-1')).resolves.toEqual({ defaultPlayer: 'web' })
    await expect(setPlayerPreferences(deps, 'user-1', { defaultPlayer: 'infuse' })).resolves.toEqual({
      defaultPlayer: 'infuse',
    })
    await expect(getPlayerPreferences(deps, 'user-1')).resolves.toEqual({ defaultPlayer: 'infuse' })
    await expect(getPlayerPreferences(deps, 'user-2')).resolves.toEqual({ defaultPlayer: 'web' })
  })
})
