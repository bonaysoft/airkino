import type { ArchivedFile } from '@server/domain/media-file'
import { createMemoryUserSettings } from '@server/modules/identity'
import { type CatalogKey, episodeKey, movieKey, PROVIDERS, seriesKey } from '@server/modules/library'
import { createMemorySiteSettings } from '@server/modules/platform'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from '../deps'
import { videoKind } from './video'

function archived(overrides: Partial<ArchivedFile>): ArchivedFile {
  return {
    downloadId: 'download-1',
    mediaKey: 'tmdb:movie:550',
    releaseTitle: 'Fight.Club.1999.2160p.UHD.BluRay.REMUX',
    infoHash: 'abc',
    storageId: 'storage-1',
    objectKey: 'library/Movies/Fight Club (1999)/Fight Club.mkv',
    fileName: 'Fight Club.mkv',
    contentType: 'video/x-matroska',
    sizeBytes: 10,
    fileIdx: null,
    ...overrides,
  }
}

/** A library that knows every title already, so placing a file reads no card. */
function fakeDeps(listed: string[] = ['tmdb']) {
  const schedule = vi.fn(async () => ({
    title: 'One Piece',
    posterUrl: null,
    animation: true,
    releases: [],
    externalIds: null,
    episodes: [
      { date: '2024-03-31', seasonNumber: 21, episodeNumber: 99, episodeTitle: null, seasonFinale: false },
      { date: '2024-04-07', seasonNumber: 22, episodeNumber: 2, episodeTitle: null, seasonFinale: false },
      { date: '2024-04-07', seasonNumber: 22, episodeNumber: 1, episodeTitle: null, seasonFinale: false },
    ],
  }))
  const airing = vi.fn(async (_baseUrl: string, _tmdbId: number, absolute: number) =>
    absolute === 1100 ? { date: '2024-04-07', sameDayBefore: 1 } : null,
  )
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => listed,
    },
    libraryCatalog: { knows: async () => true },
    mediaProvider: { schedule },
    animeEpisodes: { airing },
  } as unknown as Deps
  return { deps, schedule, airing }
}

const season = (tmdbId: number, seasonNumber: number): CatalogKey => ({
  type: 'Season',
  series: { provider: PROVIDERS.tmdbTv, externalId: String(tmdbId) },
  seasonNumber,
})

describe('video kind', () => {
  it('files a film under its title, with the quality its release names', async () => {
    const { deps } = fakeDeps()
    expect(await videoKind.locate(deps, { from: 'download', file: archived({}) })).toEqual({
      collection: 'movies',
      items: [{ key: movieKey(550) }],
      mediaInfo: { quality: { resolution: '2160p', source: 'remux' } },
    })
    expect(
      await videoKind.locate(deps, {
        from: 'download',
        file: archived({ fileName: 'cover.jpg', contentType: 'image/jpeg' }),
      }),
    ).toBeNull()
  })

  it('places an anime episode numbered from the start of the series at the TMDB episode that aired that day [spec: library/anime-absolute-number]', async () => {
    const { deps, schedule, airing } = fakeDeps(['tmdb', 'anizip'])
    const onePiece = (fileName: string) =>
      videoKind.locate(deps, {
        from: 'download',
        file: archived({ mediaKey: 'tmdb:tv:37854', releaseTitle: null, fileName, objectKey: `k/${fileName}` }),
      })
    const keys = async (fileName: string) => (await onePiece(fileName))?.items.map((item) => item.key)

    expect(await keys('[SubsPlease] One Piece - 1100 (1080p).mkv')).toEqual([
      seriesKey(37854),
      season(37854, 22),
      episodeKey(37854, 22, 2),
    ])
    // An episode ani.zip cannot date stays on the series.
    expect(await keys('[SubsPlease] One Piece - 1101 (1080p).mkv')).toEqual([seriesKey(37854)])
    expect(await keys('One Piece - S22E03.mkv')).toEqual([
      seriesKey(37854),
      season(37854, 22),
      episodeKey(37854, 22, 3),
    ])
    expect(airing.mock.calls).toEqual([
      ['https://airmeta.test/v1/anizip', 37854, 1100],
      ['https://airmeta.test/v1/anizip', 37854, 1101],
    ])
    expect(schedule).toHaveBeenCalledTimes(1)
    expect(schedule.mock.calls[0]).toEqual([expect.anything(), 'tv', 37854, { from: '2024-04-07', to: '2024-04-07' }])

    // Without ani.zip listed, an absolute number is not looked up.
    const unlisted = fakeDeps(['tmdb'])
    const placed = await videoKind.locate(unlisted.deps, {
      from: 'download',
      file: archived({ mediaKey: 'tmdb:tv:37854', releaseTitle: null, fileName: 'One Piece - 1102.mkv' }),
    })
    expect(placed?.items.map((item) => item.key)).toEqual([seriesKey(37854)])
    expect(unlisted.airing).not.toHaveBeenCalled()
  })
})
