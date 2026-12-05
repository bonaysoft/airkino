import type { Env } from '@server/env'
import { bookWork } from '@server/test-support/composed-books'
import type { Deps } from '@server/usecases/deps'
import { NovelProviderError } from '@server/usecases/ports'
import { MetadataBusyError } from '@server/usecases/resource-errors'
import type { BookDetails, MediaDetails, MusicAlbumDetails, MusicAlbumSearchItem } from '@shared/types'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerBookRoutes } from './books'
import { registerChartRoutes } from './charts'
import type { AppEnv } from './context'
import { registerMediaRoutes } from './media'
import { registerMusicRoutes } from './music'
import { registerNovelRoutes } from './novels'
import { normalizeProblemMiddleware, requestBoundaryMiddleware } from './protocol'
import { registerResourceApiRoutes } from './resource-api'

const albumKey = 'musicbrainz:release-group:12345678-1234-4234-8234-123456789abc'
const editionKey = 'musicbrainz:release:22345678-1234-4234-8234-123456789abc'
const recordingKey = 'musicbrainz:recording:32345678-1234-4234-8234-123456789abc'
const bookKey = 'openlibrary:work:OL1W'
const bookEditionKey = 'openlibrary:edition:OL2M'
const movie = {
  id: 550,
  kind: 'movie' as const,
  title: 'Fixture',
  originalTitle: 'Fixture',
  overview: '',
  posterUrl: null,
  backdropUrl: null,
  releaseYear: '1999',
  rating: 8,
  genres: ['Drama'],
}
const season = {
  id: 101,
  seasonNumber: 0,
  title: 'Specials',
  overview: '',
  posterUrl: null,
  airDate: null,
  episodeCount: 1,
  rating: null,
  seriesId: 55,
  episodes: [
    {
      id: 1001,
      episodeNumber: 1,
      title: 'Special episode',
      overview: '',
      stillUrl: null,
      airDate: null,
      runtime: null,
      rating: null,
    },
  ],
}
const book: BookDetails = {
  mediaKey: bookKey,
  title: 'Book',
  authors: [],
  languages: [],
  firstPublishYear: null,
  coverUrl: null,
  isbnCandidates: [],
  editionKeys: [bookEditionKey],
  aliases: [],
  description: null,
  subjects: [],
  covers: [],
  workKey: bookKey,
  editionKey: bookEditionKey,
  editions: [],
}
const album: MusicAlbumSearchItem = {
  mediaKey: albumKey,
  provider: 'musicbrainz',
  resourceType: 'release-group',
  mbid: albumKey.split(':')[2],
  releaseGroupMbid: albumKey.split(':')[2],
  title: 'Album',
  artist: null,
  artists: [],
  firstReleaseDate: '2020',
  releaseYear: '2020',
  releaseDate: '2020',
  country: null,
  primaryType: 'Album',
  secondaryTypes: [],
  disambiguation: null,
  coverArt: { frontUrl: null, frontThumbnailUrl: null, backUrl: null, backThumbnailUrl: null },
}
const edition = {
  mediaKey: editionKey,
  mbid: editionKey.split(':')[2],
  title: 'Album, edition two',
  date: '2021',
  country: 'JP',
  status: 'Official',
  barcode: null,
  formats: ['CD'],
}
const track = {
  position: 1,
  number: '1',
  title: 'Recording',
  lengthMs: 123,
  recordingMbid: recordingKey.split(':')[2],
  recordingMediaKey: recordingKey,
  isrcs: [],
}
const albumDetails: MusicAlbumDetails = {
  ...album,
  detailMediaKey: albumKey,
  releaseMbid: edition.mbid,
  preferredRelease: edition,
  releases: [edition],
  country: 'JP',
  releaseDate: '2021',
  barcode: null,
  aliases: [],
  formats: ['CD'],
  media: [
    { position: 1, format: 'CD', title: null, trackCount: 1, tracks: [track] },
    { position: 2, format: 'CD', title: null, trackCount: 1, tracks: [{ ...track, title: 'Another track position' }] },
  ],
}

function fixture(catalogueOverrides: Partial<NonNullable<Deps['novelCatalogue']>> = {}) {
  const novelCatalogue = {
    chart: vi.fn(async () => [novelItem]),
    novel: vi.fn(async (platform: string, id: string) => {
      if (id === '404') throw new NovelProviderError('Novel not found.', 404)
      if (id === '502') throw new NovelProviderError('down', 502)
      return { ...novelItem, platform, id, mediaKey: `${platform}:novel:${id}`, chapterCount: 1 }
    }),
    genres: async () => [],
    browse: async () => ({ items: [], page: 1, totalPages: 0 }),
    search: vi.fn(async () => [novelItem]),
    ...catalogueOverrides,
  }
  const deps = {
    mediaSourcesRepo: {
      findEnabled: vi.fn(async () => ({ credentials: { apiKey: 'fixture' }, options: { language: 'en-US' } })),
    },
    mediaProvider: {
      searchPage: vi.fn(async () => ({ results: [movie], page: 1, totalResults: 1, totalPages: 1 })),
      discover: vi.fn(async () => ({ results: [movie], page: 1, totalResults: 1, totalPages: 1 })),
      details: vi.fn(async () => ({ ...movie, seasons: [season] }) as unknown as MediaDetails),
      titleExtras: vi.fn(async () => ({
        facts: {
          kind: 'movie' as const,
          id: 550,
          title: 'Fixture',
          originalTitle: 'Fixture',
          language: 'EN',
          originalLanguageCode: 'en',
          genres: ['Drama'],
          ids: { tmdb: '550', imdb: null, tvdb: null },
          collectionId: null,
          directorId: null,
          logoUrl: null,
          hasPreferredLogo: false,
        },
        collection: null,
        directorFilms: [movie],
        logoUrl: null,
      })),
      seasons: vi.fn(async () => [season]),
      season: vi.fn(async () => season),
      chartPage: vi.fn(async () => ({ results: [movie], ranks: [22], page: 2, totalResults: 50, totalPages: 3 })),
      personCredits: vi.fn(async () => ({
        person: { id: 7, name: 'Person' },
        credits: [
          { kind: 'cast', role: 'Hero', media: movie },
          { kind: 'crew', role: 'Director', media: movie },
        ],
      })),
      searchPeople: vi.fn(async () => [
        { id: 7, name: 'Person', knownForDepartment: 'Directing', portraitUrl: null, knownFor: ['Film'] },
      ]),
    },
    composedBooks: {
      read: vi.fn(async (kind: string, path: string, params: URLSearchParams) => {
        const page = Number(params.get('page') ?? 1)
        const pageSize = Number(params.get('pageSize') ?? 20)
        if (kind === 'work')
          return bookWork({
            requestedId: decodeURIComponent(path.split('/').at(-1) ?? ''),
            editions: Array.from({ length: 21 }, () => ({
              key: 'OL2M',
              title: book.title,
              year: null,
              isbn13: '9780140328721',
              language: null,
            })),
          })
        if (path.startsWith('charts/douban-'))
          return {
            items: Array.from({ length: pageSize }, (_, index) => {
              const offset = (page - 1) * pageSize + index
              return { work: null, doubanId: String(1000 + offset), title: `书 ${offset + 1}`, isbns13: [] }
            }),
            pagination: { page, pageSize, total: 250, totalPages: Math.ceil(250 / pageSize) },
          }
        return { items: [bookWork()], pagination: { page, pageSize, total: 1, totalPages: 1 } }
      }),
    },
    bookProvider: {
      search: vi.fn(async () => ({ results: [book], page: 1, totalResults: 1, totalPages: 1 })),
      discover: vi.fn(async () => ({ results: [book], page: 1, totalResults: 1, totalPages: 1 })),
      details: vi.fn(async (_source: unknown, key: string) => ({ ...book, mediaKey: key })),
      editions: vi.fn(async () => ({
        results: [{ mediaKey: bookEditionKey }],
        page: 2,
        totalResults: 21,
        totalPages: 2,
      })),
    },
    musicProvider: {
      search: vi.fn(async () => ({ results: [album], page: 1, totalResults: 99, totalPages: 5 })),
      details: vi.fn(async () => albumDetails),
      album: vi.fn(async () => {
        const { media: _media, aliases: _aliases, preferredRelease: _preferred, ...summary } = albumDetails
        return { ...summary, genres: ['jazz'], preferredEditionKey: editionKey }
      }),
      editions: vi.fn(async () => ({ results: [edition], page: 1, totalResults: 1, totalPages: 1 })),
      recording: vi.fn(async () => ({
        mediaKey: recordingKey,
        title: 'Recording',
        artists: [],
        durationMs: 123,
        isrcs: [],
        albumEditions: [{ mediaKey: editionKey, title: edition.title }],
        album: {
          mediaKey: albumKey,
          releaseGroupMbid: albumKey.split(':')[2],
          title: 'Album',
          primaryType: 'Album',
          releaseYear: '2020',
          coverArt: { frontUrl: null, frontThumbnailUrl: null, backUrl: null, backThumbnailUrl: null },
        },
      })),
      discover: vi.fn(async () => ({
        results: [{ ...album, mediaKey: editionKey, resourceType: 'release' }],
        page: 1,
        totalResults: 999,
        totalPages: 50,
      })),
    },
    musicCharts: {
      chart: vi.fn(async ({ kind }: { kind: string }) => ({
        results: kind === 'albums' ? [deezerAlbum] : [],
        page: 1,
        totalResults: 93,
        totalPages: 4,
      })),
      newReleases: vi.fn(async () => ({ results: [deezerAlbum], page: 1, totalResults: 1, totalPages: 1 })),
    },
    musicCountryCharts: {
      chart: vi.fn(async () => ({
        results: [{ ...deezerAlbum, mediaKey: 'applemusic:album:1440857781', provider: 'applemusic' }],
        page: 1,
        totalResults: 100,
        totalPages: 5,
      })),
    },
    spotifyCharts: {
      chart: vi.fn(async () => ({
        results: [{ ...deezerAlbum, mediaKey: 'kworb:track:t1', provider: 'kworb' }],
        page: 1,
        totalResults: 100,
        totalPages: 5,
      })),
    },
    listenBrainzCharts: {
      chart: vi.fn(async () => ({
        results: [
          { ...deezerAlbum, mediaKey: 'listenbrainz:album:abc', provider: 'listenbrainz', pageKey: editionKey },
        ],
        page: 1,
        totalResults: 100,
        totalPages: 5,
      })),
    },
    musicIds: {
      match: vi.fn(async (queries: Array<{ source: string; type: string; id: string }>) =>
        queries.map(({ source, id }) => {
          if (id === '404') return null
          if (source === 'applemusic') return undefined
          return id === '3135556'
            ? {
                musicbrainz: { recording: recordingKey.split(':')[2], releaseGroup: null, artist: null },
                title: 'Harder',
                artist: 'Daft Punk',
              }
            : { musicbrainz: null, title: 'Unknown song', artist: 'Someone' }
        }),
      ),
    },
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => ['musicbrainz', 'qidian', 'jjwxc', 'daosearch'],
      batch: async () => [],
    },
    novelCatalogue,
    metadataSettingsRepo: {
      listAddons: async () => [{ id: 'daosearch', enabled: true, apiKey: null }],
      getPreferences: async () => ({ language: null, localizedArtwork: true }),
      getMemberLanguage: async () => null,
    },
    novelProvider: {
      chapters: vi.fn(async () => [
        {
          id: '1',
          volume: null,
          title: '第一章',
          words: 1,
          publishedAt: null,
          vip: false,
          url: 'https://www.qidian.com/chapter/1010868264/1/',
        },
      ]),
    },
  }
  const app = new Hono<AppEnv>()
  app.use('*', requestBoundaryMiddleware)
  app.use('*', normalizeProblemMiddleware)
  app.use('*', async (c, next) => {
    c.set('deps', deps as unknown as Deps)
    c.set('principal', { userId: 'user-1', role: 'user' })
    await next()
  })
  const catalog = new Hono<AppEnv>()
  registerResourceApiRoutes(catalog)
  registerMediaRoutes(catalog)
  registerBookRoutes(catalog)
  registerMusicRoutes(catalog)
  registerNovelRoutes(catalog)
  app.route('/api/catalog', catalog)
  registerChartRoutes(app)
  const request = (path: string) =>
    app.fetch(new Request(`https://airkino.test${path}`), { PUBLIC_APP_ORIGIN: 'https://airkino.test' } as Env)
  return { deps, request }
}

const novelItem = {
  mediaKey: 'qidian:novel:1010868264',
  platform: 'qidian',
  id: '1010868264',
  title: '诡秘之主',
  author: '爱潜水的乌贼',
  coverUrl: null,
  synopsis: '',
  tags: [],
  status: 'finished',
  words: 4467719,
  url: 'https://www.qidian.com/book/1010868264/',
}

const deezerAlbum = {
  mediaKey: 'deezer:album:302127',
  provider: 'deezer',
  resourceType: 'album',
  pageKey: 'deezer:album:302127',
  title: 'Discovery',
  artist: 'Daft Punk',
  albumTitle: null,
  releaseType: 'album',
  releaseDate: null,
  explicit: false,
  imageUrl: 'https://cdn/disc-1000.jpg',
  thumbnailUrl: 'https://cdn/disc-500.jpg',
}

describe('catalog resources and parent relationships', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('searches novels and addresses each by its platform key, with its chapters beneath it', async () => {
    const { request, deps } = fixture()
    const search = await request(`/api/catalog/novels?q=${encodeURIComponent('诡秘')}`)
    expect(search.status).toBe(200)
    const self = `https://airkino.test/api/catalog/novels/${encodeURIComponent('qidian:novel:1010868264')}`
    expect(await search.json()).toEqual({ items: [{ ...novelItem, links: { self, chapters: `${self}/chapters` } }] })
    expect(deps.novelCatalogue.search).toHaveBeenCalledWith(
      '诡秘',
      { baseUrl: 'https://airmeta.test/v1/daosearch', apiKey: null },
      undefined,
      undefined,
    )
    expect((await request('/api/catalog/novels')).status).toBe(422)

    const novel = await request('/api/catalog/novels/qidian:novel:1010868264')
    expect(await novel.json()).toMatchObject({ title: '诡秘之主', chapterCount: 1, links: { self } })
    const chapters = await request('/api/catalog/novels/qidian:novel:1010868264/chapters')
    expect(await chapters.json()).toMatchObject({ items: [{ id: '1', title: '第一章' }] })

    expect((await request('/api/catalog/novels/fanqie:novel:1')).status).toBe(422)
    expect((await request('/api/catalog/novels/qidian:novel:404')).status).toBe(404)
    const down = await request('/api/catalog/novels/qidian:novel:502')
    expect(down.status).toBe(502)
    expect(await down.json()).toMatchObject({ title: 'The novel platform is unavailable' })
  })

  it('queries movie collections without exposing upstream sort names or ignoring filters', async () => {
    const { request, deps } = fixture()
    const response = await request('/api/catalog/movies?year=2020&orderBy=rating%20desc')
    expect(response.status).toBe(200)
    expect(deps.mediaProvider.discover.mock.calls[0]).toEqual([
      expect.any(Object),
      expect.objectContaining({ kind: 'movie', year: 2020, sortBy: 'vote_average.desc' }),
    ])
    expect(await response.json()).toMatchObject({
      items: [{ mediaKey: 'tmdb:movie:550', links: { self: 'https://airkino.test/api/catalog/movies/550' } }],
      pagination: { totalItems: 1 },
    })
    expect((await request('/api/catalog/movies?q=Film&year=2020')).status).toBe(422)
    expect((await request('/api/catalog/movies?sortBy=vote_average.desc')).status).toBe(422)
    expect((await request('/api/catalog/movies?pageSize=25')).status).toBe(422)
  })

  it('reads a novel chart through the configured provider and validates the chart id', async () => {
    const { request, deps } = fixture()
    const response = await request('/api/catalog/novel-charts/qidian-monthly-tickets')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ items: [novelItem] })
    expect(deps.novelCatalogue.chart).toHaveBeenCalledWith(
      'qidian',
      'yuepiao',
      { baseUrl: 'https://airmeta.test/v1/daosearch', apiKey: null },
      undefined,
    )
    expect((await request('/api/catalog/novel-charts/unknown')).status).toBe(422)
    expect(deps.novelCatalogue.chart).toHaveBeenCalledTimes(1)
  })

  it('returns a retry interval when the DaoSearch mirror is throttled', async () => {
    const { request } = fixture({
      genres: async () => {
        throw new MetadataBusyError(15)
      },
    })
    const response = await request('/api/catalog/novel-genres?platform=qidian')
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('15')
  })

  it('returns the upstream retry interval when direct DaoSearch is throttled', async () => {
    const { request } = fixture({
      genres: async () => {
        throw new NovelProviderError('Throttled', 429, 25)
      },
    })
    const response = await request('/api/catalog/novel-genres?platform=qidian')
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('25')
  })

  it('passes the requested page to the novel catalogue beyond page 50', async () => {
    const browse = vi.fn(async () => ({ items: [], page: 51, totalPages: 51 }))
    const { request } = fixture({
      browse,
      genres: async () => [],
      search: async () => [],
      novel: async () => {
        throw new Error('unexpected novel detail read')
      },
    })
    const result = await request('/api/catalog/novel-catalogue?platform=qidian&page=51')
    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({ items: [], page: 51, totalPages: 51 })
    expect(browse).toHaveBeenCalledWith(
      { platform: 'qidian', page: 51 },
      { baseUrl: 'https://airmeta.test/v1/daosearch', apiKey: null },
      undefined,
    )
  })

  it('keeps mixed search results as projections pointing to canonical resources', async () => {
    const { request, deps } = fixture()
    const response = await request('/api/catalog/items?q=Film&page=3')
    expect(response.status).toBe(200)
    expect(deps.mediaProvider.searchPage.mock.calls[0]).toEqual([
      expect.any(Object),
      { query: 'Film', page: 3, kind: undefined },
    ])
    expect(await response.json()).toMatchObject({
      items: [{ links: { self: 'https://airkino.test/api/catalog/movies/550' } }],
      pagination: { page: 1, pageSize: 20 },
    })
  })

  it('resolves season zero and addresses episodes within their series and season', async () => {
    const { request } = fixture()
    const seasons = await request('/api/catalog/series/55/seasons')
    expect(await seasons.json()).toMatchObject({
      items: [{ seasonNumber: 0, links: { self: 'https://airkino.test/api/catalog/series/55/seasons/0' } }],
    })
    const episode = await request('/api/catalog/series/55/seasons/0/episodes/1')
    expect(await episode.json()).toMatchObject({
      title: 'Special episode',
      links: { season: 'https://airkino.test/api/catalog/series/55/seasons/0' },
    })
    expect((await request('/api/catalog/series/55/seasons/0/episodes/2')).status).toBe(404)
  })

  it('separates person profiles from cast relationships, and embeds credits on include=credits', async () => {
    const { request, deps } = fixture()
    const profile = await (await request('/api/catalog/people/7')).json()
    expect(profile).toMatchObject({
      id: 7,
      name: 'Person',
      links: { credits: 'https://airkino.test/api/catalog/people/7/credits' },
    })
    expect(profile).not.toHaveProperty('credits')

    deps.mediaProvider.personCredits.mockClear()
    const embedded = await (await request('/api/catalog/people/7?include=credits')).json()
    expect(embedded).toMatchObject({
      id: 7,
      name: 'Person',
      credits: [
        { kind: 'cast', role: 'Hero', media: { id: 550 } },
        { kind: 'crew', role: 'Director', media: { id: 550 } },
      ],
    })
    expect(deps.mediaProvider.personCredits).toHaveBeenCalledTimes(1)

    const credits = await (await request('/api/catalog/people/7/credits')).json()
    expect(credits).toMatchObject({
      items: [
        { kind: 'cast', role: 'Hero', media: { id: 550 } },
        { kind: 'crew', role: 'Director', media: { id: 550 } },
      ],
    })
    expect(credits).not.toHaveProperty('person')
  })

  it('serves movie and series extras from dedicated endpoints', async () => {
    const { request } = fixture()
    expect(await (await request('/api/catalog/movies/550/extras')).json()).toEqual({
      collection: null,
      directorFilms: [movie],
      externalRatings: [],
    })
    expect(await (await request('/api/catalog/series/55/extras')).json()).toEqual({
      collection: null,
      directorFilms: [movie],
      externalRatings: [],
    })
  })

  it('finds people by name, each linking to their profile', async () => {
    const { request } = fixture()
    expect(await (await request('/api/catalog/people?q=Person')).json()).toEqual({
      items: [
        {
          id: 7,
          name: 'Person',
          knownForDepartment: 'Directing',
          portraitUrl: null,
          knownFor: ['Film'],
          links: { self: 'https://airkino.test/api/catalog/people/7' },
        },
      ],
    })
    expect((await request('/api/catalog/people')).status).toBe(422)
  })

  it("lists an author's works, taking exactly one of q, subject or author", async () => {
    const { request, deps } = fixture()
    const response = await request('/api/catalog/books?author=Liu%20Cixin&pageSize=12')
    expect(response.status).toBe(200)
    expect(deps.composedBooks.read).toHaveBeenCalledWith(
      'page',
      'search',
      new URLSearchParams({ page: '1', pageSize: '12', author: 'Liu Cixin', exclude: 'douban' }),
      undefined,
    )
    expect((await request('/api/catalog/books?author=Liu&q=dune')).status).toBe(422)
  })

  it('lists associated book editions while retaining one canonical edition address', async () => {
    const { request } = fixture()
    const response = await request(`/api/catalog/books/${bookKey}/editions?page=2`)
    expect(await response.json()).toMatchObject({
      items: [
        {
          links: {
            self: `https://airkino.test/api/catalog/book-editions/${encodeURIComponent(bookEditionKey)}`,
            book: `https://airkino.test/api/catalog/books/${encodeURIComponent(bookKey)}`,
          },
        },
      ],
      pagination: { totalItems: 21 },
    })
    expect((await request(`/api/catalog/books/${bookEditionKey}`)).status).toBe(422)
    const resolved = await (await request('/api/catalog/book-editions?isbn=9780140328721')).json()
    expect(resolved).toMatchObject({ items: [{ mediaKey: bookEditionKey }] })
  })

  it('puts physical discs on an edition, keeping an album independent of its selected edition', async () => {
    const { request } = fixture()
    const resource = await (await request(`/api/catalog/albums/${albumKey}`)).json()
    expect(resource).toMatchObject({
      mediaKey: albumKey,
      preferredEdition: { mediaKey: editionKey, discs: [{ position: 1 }, { position: 2 }] },
    })
    expect(resource).not.toHaveProperty('media')
    expect(resource).not.toHaveProperty('detailMediaKey')
    const first = await (await request(`/api/catalog/album-editions/${editionKey}/discs/1/tracks/1`)).json()
    const second = await (await request(`/api/catalog/album-editions/${editionKey}/discs/2/tracks/1`)).json()
    expect(first).toMatchObject({
      title: 'Recording',
      links: { self: expect.stringContaining('/discs/1/tracks/1'), recording: expect.stringContaining('/recordings/') },
    })
    expect(second).toMatchObject({
      title: 'Another track position',
      links: { self: expect.stringContaining('/discs/2/tracks/1') },
    })
    expect((await request(`/api/catalog/album-editions/${editionKey}/discs/3/tracks`)).status).toBe(404)
    expect((await request(`/api/catalog/albums/${editionKey}`)).status).toBe(422)
  })

  it('links an album to its preferred edition on request, reading only the album [spec: music/album-page-tracks-after]', async () => {
    const { request, deps } = fixture()
    const resource = await (await request(`/api/catalog/albums/${albumKey}?edition=link`)).json()
    expect(resource).toMatchObject({
      mediaKey: albumKey,
      resourceType: 'release-group',
      genres: ['jazz'],
      aliases: [],
      preferredEdition: null,
      links: {
        self: `https://airkino.test/api/catalog/albums/${encodeURIComponent(albumKey)}`,
        preferredEdition: `https://airkino.test/api/catalog/album-editions/${encodeURIComponent(editionKey)}`,
      },
    })
    expect(deps.musicProvider.details).not.toHaveBeenCalled()
    expect((await request(`/api/catalog/albums/${albumKey}?edition=other`)).status).toBe(422)
  })

  it('addresses recordings independently of the disc positions that reference them', async () => {
    const { request } = fixture()
    const resource = await (await request(`/api/catalog/recordings/${recordingKey}`)).json()
    expect(resource).toMatchObject({
      mediaKey: recordingKey,
      albumEditions: [
        { links: { self: `https://airkino.test/api/catalog/album-editions/${encodeURIComponent(editionKey)}` } },
      ],
    })
  })

  it('names the album a recording is filed under, at its own address [spec: music/pages-by-musicbrainz-id]', async () => {
    const { request } = fixture()
    const resource = (await (await request(`/api/catalog/recordings/${recordingKey}`)).json()) as { album: unknown }
    expect(resource.album).toMatchObject({
      mediaKey: albumKey,
      title: 'Album',
      links: { self: `https://airkino.test/api/catalog/albums/${encodeURIComponent(albumKey)}` },
    })
  })

  it('answers a music service item with the MusicBrainz ids AirMeta matched it to [spec: music/not-yet-in-musicbrainz]', async () => {
    const { request, deps } = fixture()
    const matched = await request('/api/catalog/music-source-items/deezer/track/3135556')
    expect(matched.status).toBe(200)
    expect(await matched.json()).toMatchObject({
      source: 'deezer',
      type: 'track',
      id: '3135556',
      musicbrainz: { recording: recordingKey.split(':')[2] },
      sourceUrl: 'https://www.deezer.com/track/3135556',
      links: { self: 'https://airkino.test/api/catalog/music-source-items/deezer/track/3135556' },
    })
    expect(deps.musicIds.match).toHaveBeenCalledWith([{ source: 'deezer', type: 'track', id: '3135556' }])

    const unmatched = await (
      await request('/api/catalog/music-source-items/spotify/album/4LH4d3cOWNNsVw41Gqt2kv')
    ).json()
    expect(unmatched).toMatchObject({
      musicbrainz: null,
      title: 'Unknown song',
      artist: 'Someone',
      sourceUrl: 'https://open.spotify.com/album/4LH4d3cOWNNsVw41Gqt2kv',
    })
    expect((await request('/api/catalog/music-source-items/deezer/artist/404')).status).toBe(404)
    const unreachable = await request('/api/catalog/music-source-items/applemusic/track/1440857781')
    expect(unreachable.status).toBe(502)
    expect(((await unreachable.json()) as { type: string }).type).toMatch(/upstream-unavailable$/)
    // Neither an unknown service nor an id the service could not have is asked of AirMeta.
    expect((await request('/api/catalog/music-source-items/tidal/track/1')).status).toBe(422)
    expect((await request('/api/catalog/music-source-items/spotify/track/123')).status).toBe(422)
    expect(deps.musicIds.match).toHaveBeenCalledTimes(4)
  })

  it('exposes filters on album collections and omits invented totals', async () => {
    const { request, deps } = fixture()
    const response = await request('/api/catalog/albums?genre=jazz&year=2024&releaseType=ep&pageSize=25')
    expect(deps.musicProvider.search.mock.calls[0]).toEqual([
      expect.objectContaining({ musicbrainz: expect.objectContaining({ baseUrl: 'https://musicbrainz.org/ws/2' }) }),
      expect.objectContaining({ genre: 'jazz', year: '2024', releaseType: 'ep', pageSize: 25 }),
    ])
    expect(await response.json()).toMatchObject({ pagination: { page: 1, pageSize: 25 } })
    expect((await request('/api/catalog/albums?mode=popular')).status).toBe(422)
  })

  it('publishes composed charts when AirMeta is reachable and hides them during an outage', async () => {
    const { request, deps } = fixture()
    const providers = vi.spyOn(deps.metadataCloud, 'providers').mockResolvedValue(['musicbrainz'])
    const response = await request('/charts')
    const { items } = (await response.json()) as { items: { source: string }[] }
    expect(items.map(({ source }) => source)).toContain('deezer')
    expect(items.map(({ source }) => source)).toContain('listenbrainz')
    expect(items.map(({ source }) => source)).toContain('openlibrary')
    expect((await request('/charts/album-editions-popular')).status).toBe(200)
    expect((await request('/charts/album-editions-popular/entries')).status).toBe(200)
    expect(deps.listenBrainzCharts.chart).toHaveBeenCalledOnce()
    providers.mockResolvedValue([])
    const unavailable = (await (await request('/charts')).json()) as { items: typeof items }
    expect(new Set(unavailable.items.map(({ source }) => source))).toEqual(new Set(['tmdb']))
    expect((await request('/charts/album-editions-popular')).status).toBe(404)
  })

  it('rejects a 257-character album query before calling the provider', async () => {
    const { request, deps } = fixture()
    expect((await request(`/api/catalog/albums?q=${'a'.repeat(257)}`)).status).toBe(400)
    expect(deps.musicProvider.search).not.toHaveBeenCalled()
  })

  it('publishes chart definitions and validates their periods and entry types', async () => {
    const { request } = fixture()
    const definitions = await request('/charts')
    expect(await definitions.json()).toMatchObject({
      items: expect.arrayContaining([
        {
          id: 'album-editions-popular',
          title: expect.any(String),
          itemTypes: ['album-edition'],
          periods: ['week', 'month', 'year', 'all'],
          defaultPeriod: 'all',
          source: 'listenbrainz',
          links: expect.any(Object),
        },
      ]),
    })
    expect((await request('/charts/screen-trending/entries?period=year')).status).toBe(422)
    expect((await request('/charts/movies-popular/entries?genre=jazz')).status).toBe(422)
    expect((await request('/charts/missing/entries')).status).toBe(404)
    const entries = await (await request('/charts/album-editions-popular/entries?period=week')).json()
    expect(entries).toMatchObject({
      items: [
        {
          rank: 1,
          item: { resourceType: 'album', pageKey: editionKey },
        },
      ],
      pagination: { page: 1, pageSize: 20 },
    })
    expect(entries).toHaveProperty('pagination.totalItems', 100)
  })

  it("serves Douban's Top 250 and new books, each book at its Douban id [spec: books/douban-charts]", async () => {
    const { request, deps } = fixture()
    deps.metadataCloud.providers = async () => ['doubanbook']
    expect(await (await request('/charts/books-douban-top250')).json()).toMatchObject({ source: 'doubanbook' })
    const response = await request('/charts/books-douban-top250/entries?page=2&pageSize=24')
    expect(response.status).toBe(200)
    expect(deps.composedBooks.read).toHaveBeenCalledExactlyOnceWith(
      'page',
      'charts/douban-top250',
      new URLSearchParams({ page: '2', pageSize: '24' }),
      undefined,
    )
    const entries = (await response.json()) as { items: unknown[]; pagination: unknown }
    expect(entries.items).toHaveLength(24)
    expect(entries.items[0]).toMatchObject({
      rank: 25,
      item: { mediaKey: 'doubanbook:book:1024', title: '书 25', links: { self: expect.stringContaining('/books/') } },
    })
    expect(entries.pagination).toEqual({ page: 2, pageSize: 24, totalItems: 250, totalPages: 11 })
    expect((await request('/charts/books-douban-new/entries')).status).toBe(200)
    expect(deps.composedBooks.read).toHaveBeenLastCalledWith('page', 'charts/douban-new', expect.anything(), undefined)
  })

  it('serves Deezer charts by genre, with their totals [spec: music/charts-from-deezer]', async () => {
    const { request, deps } = fixture()
    expect(await (await request('/charts/albums-top')).json()).toMatchObject({
      id: 'albums-top',
      genres: true,
      source: 'deezer',
    })
    const response = await request('/charts/albums-top/entries?genre=152&pageSize=24')
    expect(deps.musicCharts.chart).toHaveBeenCalledExactlyOnceWith({
      kind: 'albums',
      genreId: 152,
      page: 1,
      pageSize: 24,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      items: [{ rank: 1, item: { mediaKey: 'deezer:album:302127', title: 'Discovery', links: {} } }],
      pagination: { page: 1, pageSize: 24, totalItems: 93, totalPages: 4 },
    })
    await request('/charts/artists-top/entries')
    expect((await request('/charts/albums-new/entries')).status).toBe(200)

    expect((await request('/charts/albums-top/entries?genre=999')).status).toBe(422)
    expect((await request('/charts/albums-new/entries?genre=152')).status).toBe(422)
    expect((await request('/charts/album-editions-popular/entries?genre=152')).status).toBe(422)
  })

  it("serves a country's Apple Music chart, with its total [spec: music/charts-by-country]", async () => {
    const { request, deps } = fixture()
    expect(await (await request('/charts/songs-country')).json()).toMatchObject({
      countries: true,
      source: 'applemusic',
    })
    const response = await request('/charts/albums-country/entries?country=cn')
    expect(deps.musicCountryCharts.chart).toHaveBeenCalledExactlyOnceWith({
      country: 'cn',
      kind: 'albums',
      page: 1,
      pageSize: 20,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      items: [{ rank: 1, item: { mediaKey: 'applemusic:album:1440857781', provider: 'applemusic' } }],
      pagination: { totalItems: 100, totalPages: 5 },
    })
    await request('/charts/songs-country/entries?country=jp')

    expect((await request('/charts/albums-country/entries')).status).toBe(422)
    expect((await request('/charts/albums-country/entries?country=zz')).status).toBe(422)
    expect((await request('/charts/albums-top/entries?country=cn')).status).toBe(422)
  })

  it("serves a country's Spotify chart from kworb.net, but not for a country Spotify does not chart [spec: music/charts-spotify-by-country]", async () => {
    const { request, deps } = fixture()
    const response = await request('/charts/songs-spotify/entries?country=jp&pageSize=20')
    expect(deps.spotifyCharts.chart).toHaveBeenCalledExactlyOnceWith({ country: 'jp', page: 1, pageSize: 20 })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      items: [{ rank: 1, item: { mediaKey: 'kworb:track:t1', provider: 'kworb' } }],
      pagination: { totalItems: 100, totalPages: 5 },
    })
    expect((await request('/charts/songs-spotify/entries?country=cn')).status).toBe(422)
    expect((await request('/charts/songs-spotify/entries')).status).toBe(422)
    expect((await request('/charts/songs-spotify/entries?country=jp&pageSize=51')).status).toBe(422)
  })
})
