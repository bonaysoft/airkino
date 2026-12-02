import type { MediaDetails, MetadataLanguage, MetadataPreferences } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  enrichMediaDetails,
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

function createDeps(addons: MetadataAddonRecord[] = [], preferences: Partial<MetadataPreferences> = {}) {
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
      providers: async () => ['tmdb', 'musicbrainz', 'coverartarchive', 'openlibrary'],
    },
    metadataSettingsRepo,
    metadataAddons,
    mediaProvider,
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
  it('lists every add-on with a masked key, and refuses to turn a keyed one on without a key', async () => {
    const { deps } = createDeps([
      { id: 'omdb', enabled: true, apiKey: 'secret-abcd', updatedAt: '2026-12-01T00:00:00.000Z' },
    ])
    await expect(listMetadataAddons(deps)).resolves.toEqual([
      { id: 'omdb', enabled: true, requiresKey: true, keyHint: 'abcd', updatedAt: '2026-12-01T00:00:00.000Z' },
      { id: 'fanart', enabled: false, requiresKey: true, keyHint: null, updatedAt: null },
      { id: 'bangumi', enabled: false, requiresKey: false, keyHint: null, updatedAt: null },
    ])
    await expect(updateMetadataAddon(deps, 'fanart', { enabled: true })).rejects.toThrow(
      'fanart.tv needs an API key before it can be turned on.',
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

  it('shows the original title when the display language is each title’s own', async () => {
    const { deps } = createDeps([], { language: 'original' })
    await expect(readMetadataSample(deps, 'tmdb')).resolves.toMatchObject({
      title: 'Dune: Part Two',
      language: 'original',
    })
  })
})

describe('enrichMediaDetails', () => {
  it('leaves a title alone when no add-on is on', async () => {
    const { deps, metadataAddons } = createDeps()
    const item = details()
    await expect(enrichMediaDetails(deps, item, cloudTarget)).resolves.toEqual(item)
    expect(metadataAddons.omdbRatings).not.toHaveBeenCalled()
  })

  it('adds OMDb scores and a fanart.tv logo in the display language', async () => {
    const { deps, metadataAddons } = createDeps([
      { id: 'omdb', enabled: true, apiKey: 'omdb-key', updatedAt: null },
      { id: 'fanart', enabled: true, apiKey: 'fanart-key', updatedAt: null },
    ])
    const enriched = await enrichMediaDetails(deps, details(), cloudTarget)
    expect(enriched.externalRatings).toHaveLength(2)
    expect(enriched.logoUrl).toBe('https://assets.fanart.tv/logo.png')
    expect(metadataAddons.fanartLogo).toHaveBeenCalledWith('fanart-key', { kind: 'movie', tmdbId: 693134 }, 'zh')

    // A series is looked up by its TVDB id, with the original art when localized art is off.
    await enrichMediaDetails(deps, details({ kind: 'tv', ids: { tmdb: '1', imdb: null, tvdb: '42' } }), {
      ...cloudTarget,
      localizedArtwork: false,
    })
    expect(metadataAddons.fanartLogo).toHaveBeenLastCalledWith('fanart-key', { kind: 'tv', tvdbId: '42' }, null)
    // Without a TVDB id there is nothing to look up; with a TMDB logo there is no need.
    metadataAddons.fanartLogo.mockClear()
    await enrichMediaDetails(deps, details({ kind: 'tv', ids: { tmdb: '1', imdb: null, tvdb: null } }), cloudTarget)
    await enrichMediaDetails(deps, details({ logoUrl: 'https://tmdb/logo.png' }), cloudTarget)
    expect(metadataAddons.fanartLogo).not.toHaveBeenCalled()
  })

  it('keeps the title when an add-on cannot answer', async () => {
    const { deps, metadataAddons } = createDeps([
      { id: 'omdb', enabled: true, apiKey: 'omdb-key', updatedAt: null },
      { id: 'fanart', enabled: true, apiKey: 'fanart-key', updatedAt: null },
      { id: 'bangumi', enabled: true, apiKey: null, updatedAt: null },
    ])
    metadataAddons.omdbRatings.mockRejectedValueOnce(new Error('down'))
    metadataAddons.fanartLogo.mockRejectedValueOnce(new Error('down'))
    metadataAddons.bangumiSearch.mockRejectedValueOnce(new Error('down'))
    const item = details({ language: 'JA', genres: ['Animation'] })
    await expect(enrichMediaDetails(deps, item, cloudTarget)).resolves.toEqual(item)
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
    const enriched = await enrichMediaDetails(deps, anime, cloudTarget)
    expect(metadataAddons.bangumiSearch).toHaveBeenCalledWith('葬送のフリーレン')
    expect(enriched.title).toBe('葬送的芙莉莲')
    expect(enriched.externalRatings).toEqual([
      { source: 'bangumi', value: '9.0', url: 'https://bgm.tv/subject/400602' },
    ])

    // A Chinese TMDB name stays; an English reader keeps TMDB's name.
    await expect(enrichMediaDetails(deps, { ...anime, title: '葬送的芙莉莲' }, cloudTarget)).resolves.toMatchObject({
      title: '葬送的芙莉莲',
    })
    const english: SourceTarget = { ...cloudTarget, language: 'en-US' }
    await expect(enrichMediaDetails(deps, anime, english)).resolves.toMatchObject({ title: 'Sousou no Frieren' })
    // Not anime: Bangumi is not asked.
    metadataAddons.bangumiSearch.mockClear()
    await enrichMediaDetails(deps, details({ language: 'JA', genres: ['Drama'] }), cloudTarget)
    expect(metadataAddons.bangumiSearch).not.toHaveBeenCalled()
  })
})
