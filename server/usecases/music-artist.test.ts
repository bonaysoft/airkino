import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { ARTIST_PROFILE_FOUND_TTL_MS, ARTIST_PROFILE_MISSING_RETRY_MS, getMusicArtistPage } from './music-artist'
import { ARTWORK_FOUND_TTL_MS } from './music-artwork'
import type {
  InstanceSettingsRepo,
  MusicArtistProfileRecord,
  MusicArtistProfilesRepo,
  MusicArtworkRecord,
  MusicArtworkRepo,
} from './ports'
import { MetadataBusyError } from './resource-errors'

const lookup = {
  mediaKey: 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711',
  mbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711',
  name: 'Radiohead',
  type: 'Group',
  country: 'GB',
  disambiguation: null,
  beginYear: '1991',
  endYear: null,
  genres: [],
  albums: [],
  links: {},
  deezerIds: ['399'],
  wikidataId: 'Q44190',
}

function depsWith(
  listed: string[] | null,
  options: {
    fanart?: { backgroundUrl: string | null; photoUrl: string | null }
    deezer?: { imageUrl: string; thumbnailUrl: string } | null
  } = {},
) {
  const asked: unknown[] = []
  const deps = {
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataSettingsRepo: { listAddons: async () => [], getPreferences: async () => null },
    metadataCloud: listed && {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => listed,
      batch: async () => [],
    },
    musicProvider: { artist: async () => lookup },
    artistAlbums: listed && {
      read: vi.fn(async () => ({
        photoUrl: options.deezer === undefined ? 'https://cdn/radiohead.jpg' : (options.deezer?.imageUrl ?? null),
        albums: [],
      })),
    },
    metadataAddons: {
      fanartArtist: async () => options.fanart ?? { backgroundUrl: null, photoUrl: null },
    },
    artistProfile: {
      profile: async (sources: unknown, artist: unknown) => {
        asked.push({ sources, artist })
        return { biography: null }
      },
    },
  }
  return { deps: deps as never as Deps, asked }
}

describe('artist page', () => {
  it('shows the Deezer photo, the fanart.tv background and the biography from the sources AirMeta lists [spec: music/artist-profile]', async () => {
    const { deps, asked } = depsWith(['musicbrainz', 'deezer', 'fanart', 'wikidata', 'wikipedia'], {
      fanart: { backgroundUrl: 'https://fanart/radiohead-wide.jpg', photoUrl: null },
    })
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({
      name: 'Radiohead',
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: 'https://fanart/radiohead-wide.jpg',
      biography: null,
    })
    expect(page).not.toHaveProperty('deezerIds')
    expect(page).not.toHaveProperty('wikidataId')
    expect(asked).toEqual([
      {
        sources: { wikidata: 'https://airmeta.test/v1/wikidata', wikipedia: 'https://airmeta.test/v1/wikipedia' },
        artist: { wikidataId: 'Q44190' },
      },
    ])
  })

  it('backfills one batch of albums beyond the first screen and pauses during cooldown', async () => {
    const { deps } = depsWith(['musicbrainz', 'deezer'])
    const albums = Array.from({ length: 60 }, (_, index) => ({
      mediaKey: `musicbrainz:release-group:${index}`,
      resourceType: 'release-group',
      title: `Album ${index}`,
      artist: 'Radiohead',
      deezerAlbumId: String(index + 100),
    }))
    const jobs: (() => Promise<void>)[] = []
    const kept = new Map<string, MusicArtworkRecord>()
    let coolingDown = true
    const albumCovers = vi.fn(async (queries: unknown[]) => queries.map(() => null))
    const withBackfill = {
      ...deps,
      defer: (job: () => Promise<void>) => jobs.push(job),
      musicProvider: { artist: async () => ({ ...lookup, albums }) },
      musicArtwork: { ...deps.musicArtwork, albumCovers },
      musicArtworkRepo: {
        find: async (keys: string[]) => new Map([...kept].filter(([key]) => keys.includes(key))),
        save: async (records: MusicArtworkRecord[]) => {
          for (const record of records) kept.set(record.subjectKey, record)
        },
      },
      instanceSettingsRepo: {
        getMany: async () => (coolingDown ? { metadata_busy_until: String(Date.now() + 60_000) } : {}),
      },
    } as unknown as Deps
    const first = await getMusicArtistPage(withBackfill, lookup.mediaKey)
    expect(first.albums[0]).not.toHaveProperty('deezerAlbumId')
    await jobs.shift()?.()
    expect(albumCovers).not.toHaveBeenCalled()

    coolingDown = false
    await getMusicArtistPage(withBackfill, lookup.mediaKey)
    expect(albumCovers).not.toHaveBeenCalled()
    await jobs.shift()?.()
    expect(albumCovers.mock.calls[0]?.[0]).toHaveLength(24)
    expect(albumCovers.mock.calls[0]?.[0][0]).toMatchObject({ deezerAlbumId: '124' })
    await getMusicArtistPage(withBackfill, lookup.mediaKey)
    await jobs.shift()?.()
    expect(albumCovers.mock.calls[1]?.[0]).toHaveLength(12)
  })

  it("shows Deezer's photo of the artist even when fanart.tv has one, as the Discover card does [spec: music/artist-photo-deezer-first]", async () => {
    const { deps } = depsWith(['musicbrainz', 'deezer', 'fanart'], {
      fanart: { backgroundUrl: 'https://fanart/radiohead-wide.jpg', photoUrl: 'https://fanart/radiohead-thumb.jpg' },
    })
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: 'https://fanart/radiohead-wide.jpg',
    })
  })

  it("shows fanart.tv's photo only when Deezer has none of the artist [spec: music/artist-photo-deezer-first]", async () => {
    const { deps } = depsWith(['musicbrainz', 'deezer', 'fanart'], {
      deezer: null,
      fanart: { backgroundUrl: null, photoUrl: 'https://fanart/radiohead-thumb.jpg' },
    })
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({ photoUrl: 'https://fanart/radiohead-thumb.jpg', backgroundUrl: null })
  })

  it("falls back to Deezer's photo when fanart.tv settings or fanart.tv itself cannot be read", async () => {
    const { deps } = depsWith(['musicbrainz', 'deezer', 'fanart'])
    const failingFanart = {
      ...(deps as never as Record<string, unknown>),
      metadataAddons: { fanartArtist: async () => Promise.reject(new Error('fanart down')) },
    } as never as Deps
    await expect(getMusicArtistPage(failingFanart, lookup.mediaKey)).resolves.toMatchObject({
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: null,
    })
    const failingSettings = {
      ...(deps as never as Record<string, unknown>),
      metadataSettingsRepo: {
        listAddons: async () => Promise.reject(new Error('d1 down')),
        getPreferences: async () => null,
      },
    } as never as Deps
    await expect(getMusicArtistPage(failingSettings, lookup.mediaKey)).resolves.toMatchObject({
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: null,
    })
  })

  it('opens with what is known when there is no AirMeta [spec: music/artist-profile-partial]', async () => {
    const { deps, asked } = depsWith(null)
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({ photoUrl: null, backgroundUrl: null, biography: null })
    expect(asked).toMatchObject([{ sources: {} }])
  })

  it('reuses the stored profile and fetches the photo with the discography [spec: music/artwork-kept]', async () => {
    const NOW = Date.UTC(2026, 11, 5, 12)
    const artworks = new Map<string, MusicArtworkRecord>()
    const profiles = new Map<string, MusicArtistProfileRecord>()
    const musicArtworkRepo: MusicArtworkRepo = {
      async find(keys) {
        return new Map(
          keys.flatMap((key) => (artworks.has(key) ? [[key, artworks.get(key) as MusicArtworkRecord]] : [])),
        )
      },
      async save(records) {
        for (const record of records) artworks.set(record.subjectKey, record)
      },
    }
    const musicArtistProfilesRepo: MusicArtistProfilesRepo = {
      async get(artistKey) {
        return profiles.get(artistKey) ?? null
      },
      async save(record) {
        profiles.set(record.artistKey, record)
      },
    }
    const readAlbums = vi.fn(async () => ({ photoUrl: 'https://cdn/rh.jpg', albums: [] }))
    const fanartArtist = vi.fn(async () => ({
      backgroundUrl: 'https://fanart/rh-bg.jpg',
      photoUrl: 'https://fanart/rh-thumb.jpg',
    }))
    const profileRead = vi.fn(async () => ({
      biography: { summary: 'English rock band.', url: 'https://en.wikipedia.org/wiki/Radiohead' },
    }))
    const deps = {
      mediaSourcesRepo: { findEnabled: async () => null },
      metadataSettingsRepo: { listAddons: async () => [], getPreferences: async () => null },
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['musicbrainz', 'deezer', 'fanart', 'wikidata', 'wikipedia'],
        batch: async () => [],
      },
      musicProvider: { artist: async () => lookup },
      artistAlbums: { read: readAlbums },
      musicArtworkRepo,
      musicArtistProfilesRepo,
      metadataAddons: { fanartArtist },
      artistProfile: { profile: profileRead },
    } as unknown as Deps

    const first = await getMusicArtistPage(deps, lookup.mediaKey, NOW)
    expect(first).toMatchObject({
      photoUrl: 'https://cdn/rh.jpg',
      backgroundUrl: 'https://fanart/rh-bg.jpg',
      biography: { summary: 'English rock band.', url: 'https://en.wikipedia.org/wiki/Radiohead' },
    })
    expect(readAlbums).toHaveBeenCalledExactlyOnceWith(lookup.mbid)
    expect(fanartArtist).toHaveBeenCalledTimes(1)
    expect(profileRead).toHaveBeenCalledTimes(1)
    expect(profiles.get(lookup.mediaKey)).toMatchObject({
      status: 'found',
      expiresAt: NOW + ARTIST_PROFILE_FOUND_TTL_MS,
    })

    // The composed lookup runs once per view. The profile stays fresh.
    readAlbums.mockClear()
    fanartArtist.mockClear()
    profileRead.mockClear()
    const second = await getMusicArtistPage(deps, lookup.mediaKey, NOW + 60_000)
    expect(second).toEqual(first)
    expect(readAlbums).toHaveBeenCalledExactlyOnceWith(lookup.mbid)
    expect(fanartArtist).not.toHaveBeenCalled()
    expect(profileRead).not.toHaveBeenCalled()
  })

  it('shares fanart fallback photo into music_artworks when Deezer has none, remembers missing profiles, and notes fanart 429', async () => {
    const NOW = Date.UTC(2026, 11, 5, 12)
    const artworks = new Map<string, MusicArtworkRecord>()
    const profiles = new Map<string, MusicArtistProfileRecord>()
    const musicArtworkRepo: MusicArtworkRepo = {
      async find(keys) {
        return new Map(
          keys.flatMap((key) => (artworks.has(key) ? [[key, artworks.get(key) as MusicArtworkRecord]] : [])),
        )
      },
      async save(records) {
        for (const record of records) artworks.set(record.subjectKey, record)
      },
    }
    const musicArtistProfilesRepo: MusicArtistProfilesRepo = {
      async get(artistKey) {
        return profiles.get(artistKey) ?? null
      },
      async save(record) {
        profiles.set(record.artistKey, record)
      },
    }
    const extendMetadataCooldown = vi.fn(async () => undefined)
    const fanartArtist = vi.fn(
      async (): Promise<{ backgroundUrl: string | null; photoUrl: string | null }> => ({
        backgroundUrl: null,
        photoUrl: 'https://fanart/fallback.jpg',
      }),
    )
    const deps = {
      mediaSourcesRepo: { findEnabled: async () => null },
      metadataSettingsRepo: { listAddons: async () => [], getPreferences: async () => null },
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['musicbrainz', 'deezer', 'fanart', 'wikidata', 'wikipedia'],
        batch: async () => [],
      },
      musicProvider: { artist: async () => lookup },
      musicArtworkRepo,
      musicArtistProfilesRepo,
      metadataAddons: { fanartArtist },
      artistProfile: { profile: async () => ({ biography: null }) },
      instanceSettingsRepo: { getMany: async () => ({}), extendMetadataCooldown } as unknown as InstanceSettingsRepo,
    } as unknown as Deps

    artworks.set(lookup.mediaKey, {
      subjectKey: lookup.mediaKey,
      status: 'missing',
      imageUrl: null,
      thumbnailUrl: null,
      checkedAt: NOW,
      expiresAt: NOW + 1000,
    })
    const first = await getMusicArtistPage(deps, lookup.mediaKey, NOW)
    expect(first.photoUrl).toBe('https://fanart/fallback.jpg')
    expect(artworks.get(lookup.mediaKey)).toMatchObject({
      status: 'found',
      imageUrl: 'https://fanart/fallback.jpg',
      expiresAt: NOW + ARTWORK_FOUND_TTL_MS,
    })

    // After expiry, a fanart 429 records cooldown and falls back to the stale profile without saving missing.
    fanartArtist.mockRejectedValueOnce(new MetadataBusyError(45))
    const duringBusy = await getMusicArtistPage(deps, lookup.mediaKey, NOW + ARTIST_PROFILE_FOUND_TTL_MS + 1)
    expect(extendMetadataCooldown).toHaveBeenCalledWith(
      NOW + ARTIST_PROFILE_FOUND_TTL_MS + 1 + 45_000,
      NOW + ARTIST_PROFILE_FOUND_TTL_MS + 1,
    )
    expect(duringBusy.photoUrl).toBe('https://fanart/fallback.jpg')

    // When neither fanart nor Wikipedia knows an artist, remember 'missing' until retry time.
    profiles.clear()
    artworks.clear()
    fanartArtist.mockResolvedValueOnce({ backgroundUrl: null, photoUrl: null })
    await getMusicArtistPage(deps, lookup.mediaKey, NOW)
    expect(profiles.get(lookup.mediaKey)).toMatchObject({
      status: 'missing',
      expiresAt: NOW + ARTIST_PROFILE_MISSING_RETRY_MS,
    })
  })
})

it('skips profile enrichment while another request holds the profile lane', async () => {
  const { deps, asked } = depsWith(['musicbrainz', 'wikidata', 'wikipedia'])
  deps.dispatchLanesRepo = {
    acquire: vi.fn(async (key: string, leaseOwner: string, updatedAt: string, leaseExpiresAt: string) => ({
      acquired: false,
      lane: { key, leaseOwner, updatedAt, leaseExpiresAt, nextAllowedAt: null },
    })),
    release: vi.fn(),
  }
  await expect(getMusicArtistPage(deps, lookup.mediaKey)).resolves.toMatchObject({ name: 'Radiohead', biography: null })
  expect(asked).toEqual([])
})
