import type { MediaDetails, MetadataLanguage, MetadataPreferences } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  enrichMediaExtras,
  getMemberMetadataPreferences,
  getMetadataPreferences,
  listMetadataAddons,
  readMetadataSample,
  refreshLibraryMetadata,
  requestMetadataRefresh,
  setMemberMetadataPreferences,
  updateMetadataAddon,
  updateMetadataPreferences,
} from './metadata'
import type { MediaFileRecord, MetadataAddonRecord, SourceTarget } from './ports'
import { MetadataBusyError } from './resource-errors'
import { memoryTitleSummaries } from './testing/title-summaries'

const cloudTarget = { baseUrl: 'https://metadata.airkino.test/v1/tmdb', language: 'zh-CN' }

function settingsRepo(addons: MetadataAddonRecord[] = [], preferences: Partial<MetadataPreferences> = {}) {
  let prefs: MetadataPreferences = {
    language: null,
    localizedArtwork: true,
    refreshInterval: 'weekly',
    lastRefreshedAt: null,
    refreshRequestedAt: null,
    ...preferences,
  }
  const records = [...addons]
  const memberLanguages = new Map<string, MetadataLanguage>()
  return {
    listAddons: vi.fn(async () => records),
    saveAddon: vi.fn(async (id: MetadataAddonRecord['id'], input: { enabled: boolean; apiKey: string | null }) => {
      const record = { id, ...input, updatedAt: '2026-12-02T00:00:00.000Z' }
      const index = records.findIndex((item) => item.id === id)
      if (index >= 0) records[index] = record
      else records.push(record)
      return record
    }),
    getPreferences: vi.fn(async () => prefs),
    savePreferences: vi.fn(async (input: Partial<MetadataPreferences>) => {
      prefs = { ...prefs, ...input }
      return prefs
    }),
    getMemberLanguage: vi.fn(async (userId: string) => memberLanguages.get(userId) ?? null),
    saveMemberLanguage: vi.fn(async (userId: string, language: MetadataLanguage | null) => {
      if (language) memberLanguages.set(userId, language)
      else memberLanguages.delete(userId)
    }),
  }
}

function addonsProvider() {
  return {
    omdbRatings: vi.fn(async () => ({
      title: 'Dune: Part Two',
      ratings: [
        { source: 'imdb' as const, value: '8.5/10', url: 'https://www.imdb.com/title/tt15239678/' },
        { source: 'rottenTomatoes' as const, value: '92%', url: null },
      ],
    })),
    fanartLogo: vi.fn(async () => 'https://assets.fanart.tv/logo.png'),
    mdblistRatings: vi.fn(async () => ({
      title: 'Dune: Part Two',
      ratings: [
        { source: 'imdb' as const, value: '8.5/10', url: 'https://www.imdb.com/title/tt15239678/' },
        { source: 'letterboxd' as const, value: '4.4/5', url: null },
        { source: 'trakt' as const, value: '86%', url: null },
      ],
    })),
    bangumiSearch: vi.fn(async () => ({
      id: 400602,
      name: '葬送のフリーレン',
      nameCn: '葬送的芙莉莲',
      score: 9.04,
      imageUrl: null,
    })),
    bangumiSubject: vi.fn(async () => ({
      id: 400602,
      name: '葬送のフリーレン',
      nameCn: '葬送的芙莉莲',
      score: 9,
      imageUrl: 'https://lain.bgm.tv/x.jpg',
    })),
  }
}

const MEDIA_PROVIDERS = ['tmdb', 'musicbrainz', 'coverartarchive', 'openlibrary']

function createDeps(
  addons: MetadataAddonRecord[] = [],
  preferences: Partial<MetadataPreferences> = {},
  listed: string[] = MEDIA_PROVIDERS,
) {
  const metadataSettingsRepo = settingsRepo(addons, preferences)
  const metadataAddons = addonsProvider()
  const mediaProvider = {
    summary: vi.fn(async () => ({
      id: 693134,
      kind: 'movie',
      title: '沙丘2',
      originalTitle: 'Dune: Part Two',
      posterUrl: 'https://image.tmdb.org/p.jpg',
      releaseYear: '2024',
    })),
    details: vi.fn(async (_source: unknown, _kind: unknown, _id: number) => ({ status: 'Ended' }) as MediaDetails),
  }
  const musicProvider = {
    details: vi.fn(async () => ({
      title: 'OK Computer',
      artist: 'Radiohead',
      coverArt: { frontUrl: 'https://caa/front.jpg', frontThumbnailUrl: null },
    })),
  }
  const bookProvider = {
    details: vi.fn(async () => ({ title: "Harry Potter and the Philosopher's Stone", authors: [], coverUrl: null })),
  }
  const mediaServerCatalog = {
    listStaleCataloguedFiles: vi.fn(async () => [] as MediaFileRecord[]),
    recordSeriesAiring: vi.fn(async () => {}),
  }
  const deps = {
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: {
      baseUrl: (provider: string) => `https://metadata.airkino.test/v1/${provider}`,
      providers: async () => listed,
    },
    metadataSettingsRepo,
    metadataAddons,
    mediaProvider,
    titleSummariesRepo: memoryTitleSummaries(),
    musicProvider,
    bookProvider,
    mediaServerCatalog,
  } as never as Deps
  return { deps, metadataSettingsRepo, metadataAddons, mediaProvider, musicProvider, bookProvider, mediaServerCatalog }
}

const details = (overrides: Partial<MediaDetails> = {}): MediaDetails =>
  ({
    id: 693134,
    kind: 'movie',
    title: 'Dune: Part Two',
    originalTitle: 'Dune: Part Two',
    genres: [],
    language: 'EN',
    logoUrl: null,
    ids: { tmdb: '693134', imdb: 'tt15239678', tvdb: null },
    ...overrides,
  }) as MediaDetails

describe('metadata add-ons', () => {
  it('probes DaoSearch through the configured catalogue and keeps its source link', async () => {
    const { deps } = createDeps()
    const source = 'https://daosearch.io/qidian/book/1010868264/lord-of-mysteries'
    await expect(readMetadataSample(deps, 'daosearch')).resolves.toMatchObject({ ok: false })
    const managed = {
      ...deps,
      novelCatalogue: {
        managed: async () => true,
        chart: async () => [],
        novel: async () => ({
          mediaKey: 'qidian:novel:1010868264',
          platform: 'qidian' as const,
          id: '1010868264',
          title: 'Lord of Mysteries',
          author: '',
          coverUrl: null,
          attributionUrl: source,
          synopsis: '',
          tags: [],
          status: 'finished' as const,
          words: null,
          url: 'https://www.qidian.com/book/1010868264/',
          chapterCount: null,
          updatedAt: null,
          latestChapter: null,
        }),
        genres: async () => [],
        browse: async () => ({ items: [], page: 1, totalPages: 0 }),
        search: async () => [],
      },
    }
    expect((await listMetadataAddons(managed)).find((addon) => addon.id === 'daosearch')).toMatchObject({
      enabled: false,
      servedByAirMeta: true,
      requiresKey: false,
    })
    await updateMetadataAddon(managed, 'daosearch', { enabled: true })
    await expect(readMetadataSample(managed, 'daosearch', 'en-US')).resolves.toMatchObject({
      ok: true,
      title: 'Lord of Mysteries',
      attributionUrl: source,
    })
  })

  it('lists every add-on with a masked key, and refuses to turn a keyed one on without a key', async () => {
    const { deps } = createDeps([
      { id: 'omdb', enabled: true, apiKey: 'secret-abcd', updatedAt: '2026-12-01T00:00:00.000Z' },
    ])
    const off = { servedByAirMeta: false, keyHint: null, updatedAt: null }
    const keyed = { takesKey: true, switchable: true, available: true, requiresKey: true }
    // AirMeta serves none of the add-ons here: the keyless ones it alone serves cannot be turned on.
    const unserved = {
      enabled: false,
      takesKey: false,
      switchable: false,
      available: false,
      requiresKey: false,
      ...off,
    }
    await expect(listMetadataAddons(deps)).resolves.toEqual([
      {
        id: 'omdb',
        enabled: true,
        ...keyed,
        servedByAirMeta: false,
        keyHint: 'abcd',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      { id: 'fanart', ...unserved, takesKey: true },
      { id: 'mdblist', enabled: false, ...keyed, ...off },
      { id: 'bangumi', enabled: false, takesKey: false, switchable: true, available: true, requiresKey: false, ...off },
      { id: 'deezer', ...unserved },
      { id: 'applemusic', ...unserved },
      { id: 'kworb', ...unserved },
      {
        id: 'listenbrainz',
        enabled: true,
        takesKey: false,
        switchable: false,
        available: true,
        requiresKey: false,
        ...off,
      },
      { id: 'wikipedia', ...unserved },
      { id: 'tvmaze', ...unserved },
      { id: 'anizip', ...unserved },
      { id: 'qidian', ...unserved },
      { id: 'jjwxc', ...unserved },
      { id: 'daosearch', enabled: false, ...keyed, ...off },
      // Douban Book is read only through AirMeta; Google Books has a public API. Both keep a switch.
      { id: 'doubanbook', ...unserved, switchable: true },
      {
        id: 'googlebooks',
        enabled: true,
        takesKey: false,
        switchable: true,
        available: true,
        requiresKey: false,
        ...off,
      },
    ])
    await expect(updateMetadataAddon(deps, 'deezer', { enabled: true })).rejects.toThrow(
      'Deezer is read only through AirMeta, which does not serve it now.',
    )
    await expect(updateMetadataAddon(deps, 'listenbrainz', { enabled: false })).rejects.toThrow(
      'ListenBrainz is always on when available.',
    )
    await expect(updateMetadataAddon(deps, 'fanart', { enabled: true })).rejects.toThrow(
      'AirMeta does not serve fanart.tv and no instance key is set.',
    )
    await expect(updateMetadataAddon(deps, 'fanart', { apiKey: ' key-1234 ', enabled: true })).resolves.toMatchObject({
      enabled: true,
      keyHint: '1234',
    })
    await expect(updateMetadataAddon(deps, 'bangumi', { enabled: true })).resolves.toMatchObject({ enabled: true })
    // An empty key removes the stored one, which turns a keyed add-on off only if asked.
    await expect(updateMetadataAddon(deps, 'omdb', { apiKey: '', enabled: false })).resolves.toMatchObject({
      enabled: false,
      keyHint: null,
    })
  })

  it('turns on the add-ons AirMeta serves until the administrator turns one off [spec: admin/metadata-addons-default-on]', async () => {
    const { deps } = createDeps([], {}, [...MEDIA_PROVIDERS, 'omdb', 'fanart', 'mdblist'])
    expect(
      (await listMetadataAddons(deps)).map(({ id, enabled, requiresKey, servedByAirMeta }) => ({
        id,
        enabled,
        requiresKey,
        servedByAirMeta,
      })),
    ).toEqual([
      { id: 'omdb', enabled: true, requiresKey: false, servedByAirMeta: true },
      { id: 'fanart', enabled: true, requiresKey: false, servedByAirMeta: true },
      { id: 'mdblist', enabled: true, requiresKey: false, servedByAirMeta: true },
      { id: 'bangumi', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'deezer', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'applemusic', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'kworb', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'listenbrainz', enabled: true, requiresKey: false, servedByAirMeta: false },
      { id: 'wikipedia', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'tvmaze', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'anizip', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'qidian', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'jjwxc', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'daosearch', enabled: false, requiresKey: true, servedByAirMeta: false },
      { id: 'doubanbook', enabled: false, requiresKey: false, servedByAirMeta: false },
      { id: 'googlebooks', enabled: true, requiresKey: false, servedByAirMeta: false },
    ])
    await updateMetadataAddon(deps, 'omdb', { enabled: false })
    expect((await listMetadataAddons(deps)).find((addon) => addon.id === 'omdb')?.enabled).toBe(false)

    // An add-on that needs a key and that AirMeta does not list stays off until it gets one.
    const { deps: withoutOmdb } = createDeps([], {}, [...MEDIA_PROVIDERS, 'fanart', 'mdblist'])
    expect((await listMetadataAddons(withoutOmdb)).find((addon) => addon.id === 'omdb')).toMatchObject({
      enabled: false,
      requiresKey: true,
    })
    await expect(updateMetadataAddon(withoutOmdb, 'omdb', { enabled: true })).rejects.toThrow(
      'OMDb needs an API key before it can be turned on.',
    )
  })

  it('shows fanart.tv as always on and switches between AirMeta and the saved key [spec: admin/fanart-source]', async () => {
    const { deps, metadataAddons } = createDeps([{ id: 'fanart', enabled: false, apiKey: null, updatedAt: null }], {}, [
      ...MEDIA_PROVIDERS,
      'fanart',
    ])
    expect((await listMetadataAddons(deps)).find(({ id }) => id === 'fanart')).toMatchObject({
      enabled: true,
      switchable: false,
      takesKey: true,
      available: true,
      servedByAirMeta: true,
      keyHint: null,
    })
    await expect(readMetadataSample(deps, 'fanart')).resolves.toMatchObject({ ok: true })
    expect(metadataAddons.fanartLogo).toHaveBeenLastCalledWith(
      {
        baseUrl: 'https://metadata.airkino.test/v1/fanart',
        apiKey: null,
      },
      { kind: 'movie', tmdbId: 693134 },
      'en',
    )
    await expect(updateMetadataAddon(deps, 'fanart', { apiKey: 'own-key' })).resolves.toMatchObject({
      enabled: true,
      keyHint: '-key',
    })
    await expect(readMetadataSample(deps, 'fanart')).resolves.toMatchObject({ ok: true })
    expect(metadataAddons.fanartLogo).toHaveBeenLastCalledWith(
      {
        baseUrl: 'https://webservice.fanart.tv/v3',
        apiKey: 'own-key',
      },
      { kind: 'movie', tmdbId: 693134 },
      'en',
    )
    await expect(updateMetadataAddon(deps, 'fanart', { apiKey: '' })).resolves.toMatchObject({
      enabled: true,
      keyHint: null,
    })
  })

  it('reads AirMeta without a key, and the provider itself once the administrator saves their own [spec: admin/metadata-addons-through-airmeta]', async () => {
    const listed = [...MEDIA_PROVIDERS, 'omdb', 'fanart', 'mdblist']
    const { deps, metadataAddons } = createDeps([], {}, listed)
    await enrichMediaExtras(deps, details(), null, cloudTarget)
    expect(metadataAddons.omdbRatings).toHaveBeenCalledWith(
      { baseUrl: 'https://metadata.airkino.test/v1/omdb', apiKey: null },
      'tt15239678',
    )
    expect(metadataAddons.mdblistRatings).toHaveBeenCalledWith(
      { baseUrl: 'https://metadata.airkino.test/v1/mdblist', apiKey: null },
      'movie',
      'tt15239678',
    )
    expect(metadataAddons.fanartLogo).toHaveBeenCalledWith(
      { baseUrl: 'https://metadata.airkino.test/v1/fanart', apiKey: null },
      { kind: 'movie', tmdbId: 693134 },
      'zh',
    )

    await updateMetadataAddon(deps, 'omdb', { apiKey: 'own-omdb-key' })
    await updateMetadataAddon(deps, 'mdblist', { apiKey: 'own-mdblist-key' })
    await updateMetadataAddon(deps, 'fanart', { apiKey: 'own-fanart-key' })
    await enrichMediaExtras(deps, details(), null, cloudTarget)
    expect(metadataAddons.omdbRatings).toHaveBeenLastCalledWith(
      { baseUrl: 'https://www.omdbapi.com', apiKey: 'own-omdb-key' },
      'tt15239678',
    )
    expect(metadataAddons.mdblistRatings).toHaveBeenLastCalledWith(
      { baseUrl: 'https://api.mdblist.com', apiKey: 'own-mdblist-key' },
      'movie',
      'tt15239678',
    )
    expect(metadataAddons.fanartLogo).toHaveBeenLastCalledWith(
      { baseUrl: 'https://webservice.fanart.tv/v3', apiKey: 'own-fanart-key' },
      { kind: 'movie', tmdbId: 693134 },
      'zh',
    )
  })
})

describe('metadata preferences', () => {
  it('reads and saves the preferences', async () => {
    const { deps } = createDeps()
    await expect(updateMetadataPreferences(deps, { language: 'en-US' })).resolves.toMatchObject({ language: 'en-US' })
    await expect(getMetadataPreferences(deps)).resolves.toMatchObject({ language: 'en-US', refreshInterval: 'weekly' })
  })

  it('refreshes library files older than the interval and records a full pass', async () => {
    const { deps, mediaServerCatalog, metadataSettingsRepo } = createDeps([], { refreshInterval: 'daily' })
    const now = new Date('2026-12-02T12:00:00.000Z')
    await expect(refreshLibraryMetadata(deps, 'secret', now)).resolves.toEqual({ refreshed: 0, failed: 0 })
    expect(mediaServerCatalog.listStaleCataloguedFiles).toHaveBeenCalledWith(
      { before: '2026-12-01T12:00:00.000Z', airingBefore: '2026-12-01T12:00:00.000Z' },
      40,
    )
    expect(metadataSettingsRepo.savePreferences).toHaveBeenCalledWith({ lastRefreshedAt: '2026-12-02T12:00:00.000Z' })
  })

  it('refreshes airing series daily and everything else at the chosen interval [spec: admin/metadata-refresh-airing]', async () => {
    const { deps, mediaServerCatalog } = createDeps([], { refreshInterval: 'monthly' })
    const now = new Date('2026-12-02T12:00:00.000Z')
    await refreshLibraryMetadata(deps, 'secret', now)
    expect(mediaServerCatalog.listStaleCataloguedFiles).toHaveBeenCalledWith(
      { before: '2026-11-02T12:00:00.000Z', airingBefore: '2026-12-01T12:00:00.000Z' },
      40,
    )
  })

  it('records once per series per pass whether TMDB still lists it as airing', async () => {
    const { deps, mediaServerCatalog, mediaProvider } = createDeps()
    const now = new Date('2026-12-02T12:00:00.000Z')
    const episode = (id: string, tmdbId: number) =>
      ({ id, mediaType: 'series', tmdbId, seasonNumber: null, episodeNumber: null }) as unknown as MediaFileRecord
    mediaServerCatalog.listStaleCataloguedFiles.mockResolvedValueOnce([
      episode('e1', 1),
      episode('e2', 1),
      episode('e3', 2),
    ])
    mediaProvider.details.mockImplementation(async (_source: unknown, _kind: unknown, id: number) => {
      if (id === 2) throw new Error('upstream down')
      return { status: 'Returning Series' } as MediaDetails
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await refreshLibraryMetadata(deps, 'secret', now)
    expect(mediaProvider.details).toHaveBeenCalledTimes(2)
    expect(mediaServerCatalog.recordSeriesAiring).toHaveBeenCalledTimes(1)
    expect(mediaServerCatalog.recordSeriesAiring).toHaveBeenCalledWith(1, true, now.toISOString())
    warn.mockRestore()
  })

  it('counts files that fail to refresh and leaves the full pass unrecorded', async () => {
    const { deps, mediaServerCatalog, metadataSettingsRepo } = createDeps()
    mediaServerCatalog.listStaleCataloguedFiles.mockResolvedValueOnce([
      { id: 'f1', mediaType: 'tv', seasonNumber: null, episodeNumber: null } as unknown as MediaFileRecord,
      { id: 'f2', mediaType: 'movie', tmdbId: 1, storageId: 's1' } as unknown as MediaFileRecord,
    ])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;(deps as unknown as { storagesRepo: unknown }).storagesRepo = {
      get: async () => {
        throw new Error('storage gone')
      },
    }
    await expect(refreshLibraryMetadata(deps, 'secret')).resolves.toEqual({ refreshed: 0, failed: 2 })
    expect(metadataSettingsRepo.savePreferences).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('warms calendar schedules for saved and followed titles during metadata refresh [spec: calendar/refresh-warm]', async () => {
    const { deps } = createDeps([], {}, ['tmdb', 'tvmaze'])
    const saved: unknown[] = []
    const withCalendar = {
      ...deps,
      libraryRepo: {
        listAllActiveCalendarTitles: async () => [{ mediaKey: 'tmdb:movie:550', kind: 'movie', tmdbId: 550 }],
      },
      requestsRepo: {
        list: async () => ({
          items: [{ mediaKey: 'tmdb:tv:1399', seasonNumber: 1 }],
          total: 1,
        }),
      },
      calendarSchedulesRepo: {
        list: async () => [],
        save: async (records: unknown[]) => {
          saved.push(...records)
        },
      },
      dispatchLanesRepo: {
        acquire: async () => ({ acquired: true }),
        release: async () => undefined,
      },
      mediaProvider: {
        ...deps.mediaProvider,
        schedule: vi.fn(async (_source: unknown, kind: string, id: number) => ({
          title: `${kind}-${id}`,
          posterUrl: null,
          animation: false,
          releases: kind === 'movie' ? [{ date: '2026-12-11', release: 'theatrical' }] : [],
          episodes:
            kind === 'tv'
              ? [{ date: '2026-12-08', seasonNumber: 1, episodeNumber: 1, episodeTitle: 'Pilot', seasonFinale: false }]
              : [],
          externalIds: kind === 'tv' ? { tvdb: 121361, imdb: null } : null,
        })),
      },
      airTimes: {
        airTimes: vi.fn(async () => new Map([['s1e1', '2026-12-08T01:00:00.000Z']])),
      },
      // AirMeta is not cooling down.
      instanceSettingsRepo: { getMany: async () => ({}) },
    } as never as Deps

    await refreshLibraryMetadata(withCalendar, 'secret', new Date('2026-12-04T00:00:00.000Z'))
    // One record for the movie and one for the series, covering both active quarters.
    expect(saved).toHaveLength(2)
    expect(withCalendar.mediaProvider.schedule).toHaveBeenCalledTimes(2)
  })

  it('asks for a refresh of everything older than now', async () => {
    const { deps, mediaServerCatalog } = createDeps()
    const result = await requestMetadataRefresh(deps, 'secret')
    expect(result.refreshRequestedAt).toEqual(expect.any(String))
    expect(mediaServerCatalog.listStaleCataloguedFiles).toHaveBeenCalledWith(
      { before: result.refreshRequestedAt, airingBefore: result.refreshRequestedAt },
      40,
    )
  })

  it("keeps each member's own display language, and clears it back to the instance's", async () => {
    const { deps, metadataSettingsRepo } = createDeps()
    await expect(getMemberMetadataPreferences(deps, 'u1')).resolves.toEqual({ language: null })
    await expect(setMemberMetadataPreferences(deps, 'u1', { language: 'original' })).resolves.toEqual({
      language: 'original',
    })
    await expect(getMemberMetadataPreferences(deps, 'u1')).resolves.toEqual({ language: 'original' })
    await expect(getMemberMetadataPreferences(deps, 'u2')).resolves.toEqual({ language: null })
    await setMemberMetadataPreferences(deps, 'u1', { language: null })
    expect(metadataSettingsRepo.saveMemberLanguage).toHaveBeenLastCalledWith('u1', null)
    await expect(getMemberMetadataPreferences(deps, 'u1')).resolves.toEqual({ language: null })
  })
})

describe('readMetadataSample', () => {
  it('reads each provider through its current settings', async () => {
    const { deps } = createDeps([
      { id: 'omdb', enabled: false, apiKey: 'omdb-key', updatedAt: null },
      { id: 'fanart', enabled: true, apiKey: 'fanart-key', updatedAt: null },
    ])
    await expect(readMetadataSample(deps, 'tmdb')).resolves.toMatchObject({
      ok: true,
      title: '沙丘2',
      mode: 'managed',
      language: 'en-US',
      imageShape: 'poster',
    })
    await expect(readMetadataSample(deps, 'musicbrainz')).resolves.toMatchObject({
      ok: true,
      title: 'OK Computer',
      subtitle: 'Radiohead',
      imageUrl: 'https://caa/front.jpg',
    })
    await expect(readMetadataSample(deps, 'openlibrary')).resolves.toMatchObject({ ok: true, subtitle: null })
    await expect(readMetadataSample(deps, 'omdb')).resolves.toMatchObject({ ok: true, subtitle: '8.5/10 · 92%' })
    await expect(readMetadataSample(deps, 'fanart')).resolves.toMatchObject({ ok: true, imageShape: 'logo' })
    await expect(readMetadataSample(deps, 'bangumi')).resolves.toMatchObject({
      ok: true,
      title: '葬送的芙莉莲',
      subtitle: '9',
    })
  })

  it('says why a read failed', async () => {
    const { deps, metadataAddons } = createDeps()
    await expect(readMetadataSample(deps, 'omdb')).resolves.toMatchObject({
      ok: false,
      message: 'OMDb API key is missing.',
    })
    const withKey = createDeps([{ id: 'fanart', enabled: true, apiKey: 'k', updatedAt: null }])
    withKey.metadataAddons.fanartLogo.mockResolvedValueOnce(null as never)
    await expect(readMetadataSample(withKey.deps, 'fanart')).resolves.toMatchObject({
      ok: false,
      message: 'fanart.tv has no logo for the sample title.',
    })
    metadataAddons.bangumiSubject.mockRejectedValueOnce('boom')
    await expect(readMetadataSample(deps, 'bangumi')).resolves.toMatchObject({ ok: false, message: 'The read failed.' })
  })

  it('reads a sample from each keyless outside source, and says when AirMeta does not serve one', async () => {
    const { deps: base } = createDeps([], {}, [
      ...MEDIA_PROVIDERS,
      'deezer',
      'applemusic',
      'kworb',
      'listenbrainz',
      'wikidata',
      'wikipedia',
      'tvmaze',
      'anizip',
      'qidian',
      'jjwxc',
    ])
    const chapters = vi.fn(async (_baseUrl: string, platform: string) => [
      { title: platform === 'qidian' ? '第一章 绯红' : '第一章', volume: platform === 'qidian' ? '小丑' : null },
    ])
    const discover = vi.fn(async (_targets: unknown, _input: unknown) => ({
      results: [
        { title: 'Ruby', artist: 'Jennie', coverArt: { frontUrl: 'https://caa/ruby.jpg', frontThumbnailUrl: null } },
      ],
    }))
    const deps = {
      ...(base as never as Record<string, unknown>),
      musicProvider: { discover },
      artistProfile: { profile: async () => ({ biography: { summary: 'English rock band', url: 'https://wp' } }) },
      airTimes: { airTimes: async () => new Map([['1:1', '2022-02-18T07:00:00Z']]) },
      animeEpisodes: { airing: async () => ({ date: '2023-09-29' }) },
      novelProvider: { chapters },
    } as never as Deps
    for (const source of ['deezer', 'applemusic', 'kworb'] as const) {
      await expect(readMetadataSample(deps, source)).resolves.toMatchObject({
        ok: false,
        pending: true,
        message: 'No chart sample has been refreshed yet.',
      })
    }
    await expect(readMetadataSample(deps, 'listenbrainz')).resolves.toMatchObject({
      ok: true,
      title: 'Ruby',
      imageUrl: 'https://caa/ruby.jpg',
    })
    expect(discover.mock.calls[0]?.[0]).toMatchObject({
      listenBrainzBaseUrl: 'https://metadata.airkino.test/v1/listenbrainz',
    })
    await expect(readMetadataSample(deps, 'wikipedia')).resolves.toMatchObject({
      ok: true,
      subtitle: 'English rock band',
    })
    await expect(readMetadataSample(deps, 'tvmaze')).resolves.toMatchObject({ ok: true, subtitle: '2022-02-18' })
    await expect(readMetadataSample(deps, 'anizip')).resolves.toMatchObject({ ok: true, subtitle: '2023-09-29' })
    await expect(readMetadataSample(deps, 'qidian')).resolves.toMatchObject({
      ok: true,
      title: '第一章 绯红',
      subtitle: '小丑',
    })
    await expect(readMetadataSample(deps, 'jjwxc')).resolves.toMatchObject({ ok: true, title: '第一章' })
    expect(chapters.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['https://metadata.airkino.test/v1/qidian', 'qidian'],
      ['https://metadata.airkino.test/v1/jjwxc', 'jjwxc'],
    ])

    const { deps: unserved } = createDeps()
    await expect(readMetadataSample(unserved, 'tvmaze')).resolves.toMatchObject({
      ok: false,
      message: 'AirMeta does not serve TVmaze now.',
    })
    await expect(readMetadataSample(unserved, 'qidian')).resolves.toMatchObject({
      ok: false,
      message: 'AirMeta does not serve Qidian now.',
    })
  })

  it('reads samples from Douban Book and Google Books', async () => {
    const { deps: base } = createDeps([], {}, [...MEDIA_PROVIDERS, 'doubanbook', 'googlebooks'])
    const doubanBook = vi.fn(async (_baseUrl: string, _id: string) => ({
      title: '三体',
      rating: 8.9,
      authors: ['刘慈欣'],
      coverUrl: 'https://img1.doubanio.com/s2768378.jpg',
    }))
    const googleByIsbn = vi.fn(async (_baseUrl: string, _isbn: string) => ({
      title: 'The Three-Body Problem',
      authors: ['Cixin Liu'],
      coverUrl: 'https://books.google/cover.jpg',
    }))
    const withBooks = (bookAddons: unknown) =>
      ({ ...(base as never as Record<string, unknown>), bookAddons }) as never as Deps
    const deps = withBooks({ doubanBook, googleByIsbn })

    await expect(readMetadataSample(deps, 'doubanbook')).resolves.toMatchObject({
      ok: true,
      title: '三体',
      subtitle: '8.9 · 刘慈欣',
      imageUrl: `/api/book-covers/douban?url=${encodeURIComponent('https://img1.doubanio.com/s2768378.jpg')}`,
    })
    expect(doubanBook).toHaveBeenCalledWith('https://metadata.airkino.test/v1/doubanbook', '2567698')
    await expect(readMetadataSample(deps, 'googlebooks')).resolves.toMatchObject({
      ok: true,
      title: 'The Three-Body Problem',
      subtitle: 'Cixin Liu',
      imageUrl: 'https://books.google/cover.jpg',
    })
    expect(googleByIsbn).toHaveBeenCalledWith('https://metadata.airkino.test/v1/googlebooks', '9780765382030')

    doubanBook.mockResolvedValueOnce({ title: '三体', rating: null, authors: [], coverUrl: null } as never)
    await expect(readMetadataSample(deps, 'doubanbook')).resolves.toMatchObject({
      ok: true,
      subtitle: null,
      imageUrl: null,
    })
    googleByIsbn.mockResolvedValueOnce({ title: 'Untitled', authors: [], coverUrl: null } as never)
    await expect(readMetadataSample(deps, 'googlebooks')).resolves.toMatchObject({ ok: true, subtitle: null })
    googleByIsbn.mockResolvedValueOnce(null as never)
    await expect(readMetadataSample(deps, 'googlebooks')).resolves.toMatchObject({
      ok: false,
      message: 'Google Books has no volume for the sample ISBN.',
    })
    await expect(readMetadataSample(withBooks(undefined), 'doubanbook')).resolves.toMatchObject({
      ok: false,
      message: 'Douban Book cannot be read here.',
    })
  })

  it('shows the original title when the display language is each title’s own', async () => {
    const { deps } = createDeps([], { language: 'original' })
    await expect(readMetadataSample(deps, 'tmdb')).resolves.toMatchObject({
      title: 'Dune: Part Two',
      language: 'original',
    })
  })

  it('reads chart source sample cards from kept snapshots without calling AirMeta', async () => {
    const providers = vi.fn(async () => {
      throw new Error('AirMeta should not be called when a snapshot exists')
    })
    const snapshots = new Map([
      [
        'albums-top:0',
        {
          id: 's1',
          chartId: 'albums-top' as const,
          scope: '0',
          entries: [
            {
              mediaKey: 'deezer:album:1',
              provider: 'deezer' as const,
              resourceType: 'album' as const,
              pageKey: 'musicbrainz:release-group:1',
              title: 'Discovery',
              artist: 'Daft Punk',
              albumTitle: null,
              releaseType: 'album' as const,
              releaseDate: null,
              explicit: false,
              imageUrl: 'https://dz/1000.jpg',
              thumbnailUrl: 'https://dz/500.jpg',
              standing: null,
            },
          ],
          refreshedAt: 1000,
          nextRefreshAt: 2000,
          lastErrorAt: null,
          consecutiveFailures: 0,
        },
      ],
      [
        'albums-country:us',
        {
          id: 's2',
          chartId: 'albums-country' as const,
          scope: 'us',
          entries: [
            {
              mediaKey: 'applemusic:album:2',
              provider: 'applemusic' as const,
              resourceType: 'album' as const,
              pageKey: 'applemusic:album:2',
              title: 'GNX',
              artist: 'Kendrick Lamar',
              albumTitle: null,
              releaseType: 'album' as const,
              releaseDate: null,
              explicit: false,
              imageUrl: 'https://mz/1000.jpg',
              thumbnailUrl: 'https://mz/400.jpg',
              standing: null,
            },
          ],
          refreshedAt: 1000,
          nextRefreshAt: 2000,
          lastErrorAt: null,
          consecutiveFailures: 0,
        },
      ],
      [
        'songs-spotify:jp',
        {
          id: 's3',
          chartId: 'songs-spotify' as const,
          scope: 'jp',
          entries: [
            {
              mediaKey: 'kworb:track:3',
              provider: 'kworb' as const,
              resourceType: 'track' as const,
              pageKey: 'spotify:track:3',
              title: 'Bling-Bang-Bang-Born',
              artist: 'Creepy Nuts',
              albumTitle: null,
              releaseType: null,
              releaseDate: null,
              explicit: false,
              imageUrl: 'https://caa/front.jpg',
              thumbnailUrl: 'https://caa/front-500.jpg',
              standing: null,
            },
          ],
          refreshedAt: 1000,
          nextRefreshAt: 2000,
          lastErrorAt: null,
          consecutiveFailures: 0,
        },
      ],
    ])
    const { deps: base } = createDeps()
    const deps = {
      ...(base as never as Record<string, unknown>),
      metadataCloud: { baseUrl: () => 'https://airmeta.test', providers },
      musicChartSnapshotsRepo: {
        get: async ({ chartId, scope }: { chartId: string; scope: string }) =>
          snapshots.get(`${chartId}:${scope}`) ?? null,
      },
    } as never as Deps

    await expect(readMetadataSample(deps, 'deezer')).resolves.toMatchObject({
      ok: true,
      title: 'Discovery',
      subtitle: 'Daft Punk',
      imageUrl: 'https://dz/500.jpg',
    })
    await expect(readMetadataSample(deps, 'applemusic')).resolves.toMatchObject({
      ok: true,
      title: 'GNX',
      subtitle: 'Kendrick Lamar',
      imageUrl: 'https://mz/400.jpg',
    })
    await expect(readMetadataSample(deps, 'kworb')).resolves.toMatchObject({
      ok: true,
      title: 'Bling-Bang-Bang-Born',
      subtitle: 'Creepy Nuts',
      imageUrl: 'https://caa/front-500.jpg',
    })
    expect(providers).not.toHaveBeenCalled()
  })
})

describe('enrichMediaExtras', () => {
  it('returns empty extras when no add-on is on', async () => {
    const { deps, metadataAddons } = createDeps()
    await expect(enrichMediaExtras(deps, details(), null, cloudTarget)).resolves.toEqual({
      externalRatings: [],
      logoUrl: null,
      title: null,
    })
    expect(metadataAddons.omdbRatings).not.toHaveBeenCalled()
  })

  it('adds OMDb scores and a fanart.tv logo in the display language', async () => {
    const { deps, metadataAddons } = createDeps([
      { id: 'omdb', enabled: true, apiKey: 'omdb-key', updatedAt: null },
      { id: 'fanart', enabled: true, apiKey: 'fanart-key', updatedAt: null },
    ])
    const fanartTarget = { baseUrl: 'https://webservice.fanart.tv/v3', apiKey: 'fanart-key' }
    const enriched = await enrichMediaExtras(deps, details(), null, cloudTarget)
    expect(enriched.externalRatings).toHaveLength(2)
    expect(enriched.logoUrl).toBe('https://assets.fanart.tv/logo.png')
    expect(metadataAddons.fanartLogo).toHaveBeenCalledWith(fanartTarget, { kind: 'movie', tmdbId: 693134 }, 'zh')

    // A series is looked up by its TVDB id, with the original art when localized art is off.
    await enrichMediaExtras(deps, details({ kind: 'tv', ids: { tmdb: '1', imdb: null, tvdb: '42' } }), null, {
      ...cloudTarget,
      localizedArtwork: false,
    })
    expect(metadataAddons.fanartLogo).toHaveBeenLastCalledWith(fanartTarget, { kind: 'tv', tvdbId: '42' }, null)
    // Without a TVDB id there is nothing to look up; with a TMDB or fallback logo there is no need.
    metadataAddons.fanartLogo.mockClear()
    await enrichMediaExtras(
      deps,
      details({ kind: 'tv', ids: { tmdb: '1', imdb: null, tvdb: null } }),
      null,
      cloudTarget,
    )
    await enrichMediaExtras(deps, details({ logoUrl: 'https://tmdb/logo.png' }), null, cloudTarget)
    await expect(enrichMediaExtras(deps, details(), 'https://tmdb/ja.png', cloudTarget)).resolves.toMatchObject({
      logoUrl: 'https://tmdb/ja.png',
    })
    expect(metadataAddons.fanartLogo).not.toHaveBeenCalled()
  })

  it('records AirMeta backoff for fanart logos and skips reads until it expires', async () => {
    const { deps, metadataAddons } = createDeps([], {}, [...MEDIA_PROVIDERS, 'fanart'])
    let busyUntil = 0
    const instanceSettingsRepo = {
      getMany: vi.fn(async () => ({ metadata_busy_until: String(busyUntil) })),
      getOrInsert: vi.fn(),
      set: vi.fn(),
      delete: vi.fn(),
      extendMetadataCooldown: vi.fn(async (until: number) => {
        busyUntil = until
      }),
    }
    const runtime: Deps = { ...deps, instanceSettingsRepo }
    metadataAddons.fanartLogo.mockRejectedValueOnce(new MetadataBusyError(60))

    await expect(enrichMediaExtras(runtime, details(), null, cloudTarget)).resolves.toMatchObject({ logoUrl: null })
    expect(instanceSettingsRepo.extendMetadataCooldown).toHaveBeenCalledWith(busyUntil, busyUntil - 60_000)
    await expect(enrichMediaExtras(runtime, details(), null, cloudTarget)).resolves.toMatchObject({ logoUrl: null })
    expect(metadataAddons.fanartLogo).toHaveBeenCalledTimes(1)

    busyUntil = Date.now()
    await expect(enrichMediaExtras(runtime, details(), null, cloudTarget)).resolves.toMatchObject({
      logoUrl: 'https://assets.fanart.tv/logo.png',
    })
    expect(metadataAddons.fanartLogo).toHaveBeenCalledTimes(2)
  })

  it('adds each score once, OMDb first, and MDBList for the sources OMDb does not have', async () => {
    const { deps } = createDeps([
      { id: 'omdb', enabled: true, apiKey: 'omdb-key', updatedAt: null },
      { id: 'mdblist', enabled: true, apiKey: 'mdblist-key', updatedAt: null },
    ])
    const enriched = await enrichMediaExtras(deps, details(), null, cloudTarget)
    expect(enriched.externalRatings.map((rating) => `${rating.source} ${rating.value}`)).toEqual([
      'imdb 8.5/10',
      'rottenTomatoes 92%',
      'letterboxd 4.4/5',
      'trakt 86%',
    ])
  })

  it('reads a turned-on Bangumi through AirMeta when AirMeta serves it, and its public API otherwise [spec: admin/metadata-public-addons-through-airmeta]', async () => {
    const turnedOn = [{ id: 'bangumi' as const, enabled: true, apiKey: null, updatedAt: null }]
    const anime = details({ kind: 'tv', originalTitle: '葬送のフリーレン', language: 'JA', genres: ['Animation'] })

    const served = createDeps(turnedOn, {}, [...MEDIA_PROVIDERS, 'bangumi'])
    await enrichMediaExtras(served.deps, anime, null, cloudTarget)
    expect(served.metadataAddons.bangumiSearch).toHaveBeenCalledWith(
      { baseUrl: 'https://metadata.airkino.test/v1/bangumi', viaAirMeta: true },
      '葬送のフリーレン',
    )
    expect((await listMetadataAddons(served.deps)).find((addon) => addon.id === 'bangumi')).toMatchObject({
      enabled: true,
      servedByAirMeta: true,
    })
    await readMetadataSample(served.deps, 'bangumi')
    expect(served.metadataAddons.bangumiSubject).toHaveBeenCalledWith(
      { baseUrl: 'https://metadata.airkino.test/v1/bangumi', viaAirMeta: true },
      400602,
    )

    const notServed = createDeps(turnedOn)
    await enrichMediaExtras(notServed.deps, anime, null, cloudTarget)
    expect(notServed.metadataAddons.bangumiSearch).toHaveBeenCalledWith(
      { baseUrl: 'https://api.bgm.tv', viaAirMeta: false },
      '葬送のフリーレン',
    )

    // Still off until the administrator turns it on, even while AirMeta serves it.
    const untouched = createDeps([], {}, [...MEDIA_PROVIDERS, 'bangumi'])
    await enrichMediaExtras(untouched.deps, anime, null, cloudTarget)
    expect(untouched.metadataAddons.bangumiSearch).not.toHaveBeenCalled()
  })

  it('keeps empty extras when an add-on cannot answer', async () => {
    const { deps, metadataAddons } = createDeps([
      { id: 'omdb', enabled: true, apiKey: 'omdb-key', updatedAt: null },
      { id: 'fanart', enabled: true, apiKey: 'fanart-key', updatedAt: null },
      { id: 'bangumi', enabled: true, apiKey: null, updatedAt: null },
    ])
    metadataAddons.omdbRatings.mockRejectedValueOnce(new Error('down'))
    metadataAddons.fanartLogo.mockRejectedValueOnce(new Error('down'))
    metadataAddons.bangumiSearch.mockRejectedValueOnce(new Error('down'))
    const item = details({ language: 'JA', genres: ['Animation'] })
    await expect(enrichMediaExtras(deps, item, null, cloudTarget)).resolves.toEqual({
      externalRatings: [],
      logoUrl: null,
      title: null,
    })
  })

  it('gives anime its Bangumi score and Chinese name when TMDB has none', async () => {
    const { deps, metadataAddons } = createDeps([{ id: 'bangumi', enabled: true, apiKey: null, updatedAt: null }])
    const anime = details({
      kind: 'tv',
      title: 'Sousou no Frieren',
      originalTitle: '葬送のフリーレン',
      language: 'JA',
      genres: ['动画'],
    })
    const enriched = await enrichMediaExtras(deps, anime, null, cloudTarget)
    expect(metadataAddons.bangumiSearch).toHaveBeenCalledWith(
      { baseUrl: 'https://api.bgm.tv', viaAirMeta: false },
      '葬送のフリーレン',
    )
    expect(enriched.title).toBe('葬送的芙莉莲')
    expect(enriched.externalRatings).toEqual([
      { source: 'bangumi', value: '9.0', url: 'https://bgm.tv/subject/400602' },
    ])

    // A Chinese TMDB name stays (no override); an English reader keeps TMDB's name.
    await expect(
      enrichMediaExtras(deps, { ...anime, title: '葬送的芙莉莲' }, null, cloudTarget),
    ).resolves.toMatchObject({ title: null })
    const english: SourceTarget = { ...cloudTarget, language: 'en-US' }
    await expect(enrichMediaExtras(deps, anime, null, english)).resolves.toMatchObject({ title: null })
    // Not anime: Bangumi is not asked.
    metadataAddons.bangumiSearch.mockClear()
    await enrichMediaExtras(deps, details({ language: 'JA', genres: ['Drama'] }), null, cloudTarget)
    expect(metadataAddons.bangumiSearch).not.toHaveBeenCalled()
  })
})
