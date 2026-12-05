import { parseMusicBrainzArtistKey } from '@shared/media-key'
import type {
  MusicArtistSearchItem,
  MusicCoverArt,
  MusicSearchItem,
  MusicSongSearchItem,
  ResourcePage,
} from '@shared/types'
import type { Deps } from './deps'
import { addonSources, enabledAddons } from './metadata-addon-state'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { claimMetadataRead } from './metadata-read-lease'
import type {
  AlbumArtworkQuery,
  ArtistArtworkQuery,
  MetadataReadOptions,
  MusicArtwork,
  MusicArtworkProvider,
  MusicArtworkRecord,
  MusicProvider,
} from './ports'

// Resolved covers and photos are kept in D1 (music_artworks) so library lists, artist pages and
// followed-artist checks read what the instance has already found without re-asking AirMeta.
// A definitive "no artwork found" is remembered until its retry time; transient errors (429/502)
// or single-batch palette previews that did not complete a plain search are never saved as missing.

export const ARTWORK_FOUND_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const ARTWORK_MISSING_RETRY_MS = 7 * 24 * 60 * 60 * 1000

export type MusicArtworkDeps = Partial<
  Pick<
    Deps,
    | 'metadataCloud'
    | 'musicArtwork'
    | 'musicArtworkRepo'
    | 'dispatchLanesRepo'
    | 'metadataSettingsRepo'
    | 'metadataAddons'
    | 'instanceSettingsRepo'
  >
>

export interface ArtworkReadOptions extends MetadataReadOptions {
  now?: number
  maxUnknown?: number
}

/** At most this many artists on one page are looked for on fanart.tv, one read each. */
const MAX_FANART_PHOTOS = 10
export const MUSIC_ARTWORK_VIEW_LIMIT = 24

/** The Deezer covers of these albums, by key, reading kept answers first and batching unknown ones. */
export function findAlbumArtwork(
  deps: MusicArtworkDeps,
  albums: AlbumArtworkQuery[],
  singleBatch = false,
  options?: ArtworkReadOptions,
): Promise<Map<string, MusicArtwork>> {
  const readOptions = metadataReadOptions(options)
  return findArtwork(
    deps,
    albums,
    (provider, queries) =>
      singleBatch || readOptions
        ? provider.albumCovers(queries, { ...readOptions, singleBatch })
        : provider.albumCovers(queries),
    options,
    singleBatch,
  )
}

/** Resolves a bounded batch beyond the visible albums when no drive backfill covers them. */
export function deferAlbumArtwork(deps: MusicArtworkDeps & Pick<Deps, 'defer'>, albums: AlbumArtworkQuery[]) {
  if (!deps.defer || !deps.musicArtworkRepo || albums.length <= MUSIC_ARTWORK_VIEW_LIMIT) return
  const candidates = albums.slice(MUSIC_ARTWORK_VIEW_LIMIT)
  const repo = deps.musicArtworkRepo
  deps.defer(async () => {
    if (
      deps.instanceSettingsRepo &&
      (await metadataCooldownUntil({ instanceSettingsRepo: deps.instanceSettingsRepo }, Date.now()))
    )
      return
    const kept = await repo.find(candidates.map(({ key }) => key))
    const now = Date.now()
    const due = candidates.filter(({ key }) => (kept.get(key)?.expiresAt ?? 0) <= now)
    await findAlbumArtwork(deps, due.slice(0, MUSIC_ARTWORK_VIEW_LIMIT), false, { now })
  })
}

/** The Deezer photos of these artists, by key, reading kept answers first and batching unknown ones. */
export function findArtistArtwork(
  deps: MusicArtworkDeps,
  artists: ArtistArtworkQuery[],
  options?: ArtworkReadOptions,
  boundedPreview = false,
): Promise<Map<string, MusicArtwork>> {
  const readOptions = metadataReadOptions(options)
  return findArtwork(
    deps,
    artists,
    (provider, queries) => (readOptions ? provider.artistPhotos(queries, readOptions) : provider.artistPhotos(queries)),
    options,
    boundedPreview,
  )
}

/** An artist whose photo is looked for, with their MusicBrainz id for fanart.tv. */
export interface ArtistPhotoQuery extends ArtistArtworkQuery {
  mbid?: string | null
}

/**
 * Every artist's photo, by key, by one rule wherever an artist is shown: Deezer's, and fanart.tv's
 * most liked `artistthumb` only for an artist Deezer has no photo of (no artist, or only its
 * placeholder), while fanart.tv is on. Kept answers are read first; only unknown artists ask AirMeta.
 */
export async function findArtistPhotos(
  deps: MusicArtworkDeps,
  artists: ArtistPhotoQuery[],
  now = Date.now(),
  maxUnknown?: number,
): Promise<Map<string, MusicArtwork>> {
  const unique = [...new Map(artists.map((artist) => [artist.key, artist])).values()]
  const found = new Map<string, MusicArtwork>()
  if (unique.length === 0) return found

  const freshnessClock = maxUnknown === undefined ? now : Number.NEGATIVE_INFINITY
  let { unknown } = await partitionKept(deps, unique, found, freshnessClock)
  if (maxUnknown !== undefined) {
    const visible = new Set(unique.slice(0, maxUnknown).map(({ key }) => key))
    unknown = unknown.filter(({ key }) => visible.has(key))
  }
  if (unknown.length === 0) return found
  const release = await claimMetadataRead(deps.dispatchLanesRepo, 'music-artwork')
  if (!release) return found
  try {
    if (
      deps.instanceSettingsRepo &&
      (await metadataCooldownUntil({ instanceSettingsRepo: deps.instanceSettingsRepo }, Date.now())) !== null
    )
      return found
    if (deps.dispatchLanesRepo) {
      unknown = (await partitionKept(deps, unknown, found, freshnessClock)).unknown
      if (unknown.length === 0) return found
    }

    const deezerAnswers = new Map<string, MusicArtwork | null | undefined>()
    let deezerQueried = false
    if (deps.musicArtwork && (await addonSources(deps, 'deezer'))) {
      deezerQueried = true
      try {
        const answers = await deps.musicArtwork.artistPhotos(unknown)
        unknown.forEach((artist, index) => {
          const answer = answers[index]
          deezerAnswers.set(artist.key, answer)
          if (answer) found.set(artist.key, answer)
        })
      } catch (error) {
        console.warn(`Music artwork could not be looked up: ${String(error)}`)
      }
    }

    const fanartCandidates = unknown.flatMap((artist) =>
      artist.mbid && !deezerAnswers.get(artist.key) ? [{ key: artist.key, mbid: artist.mbid }] : [],
    )
    const fanartResult = await lookupFanartArtistPhotos(deps, fanartCandidates, now)
    for (const [key, photo] of fanartResult.found) found.set(key, photo)

    if (deps.musicArtworkRepo) {
      const toSave: MusicArtworkRecord[] = []
      for (const artist of unknown) {
        const deezerPhoto = deezerAnswers.get(artist.key)
        const fanartPhoto = fanartResult.found.get(artist.key)
        if (deezerPhoto) {
          toSave.push(foundRecord(artist.key, deezerPhoto, now))
        } else if (fanartPhoto) {
          toSave.push(foundRecord(artist.key, fanartPhoto, now))
        } else if (
          deezerQueried &&
          deezerPhoto === null &&
          (!artist.mbid || !fanartResult.enabled || fanartResult.checked.has(artist.key))
        ) {
          found.delete(artist.key)
          toSave.push(missingRecord(artist.key, now))
        }
      }
      if (toSave.length > 0) await deps.musicArtworkRepo.save(toSave, now)
    }

    return found
  } finally {
    await release()
  }
}

async function lookupFanartArtistPhotos(
  deps: MusicArtworkDeps,
  artists: { key: string; mbid: string }[],
  now: number,
): Promise<{ found: Map<string, MusicArtwork>; checked: Set<string>; enabled: boolean }> {
  const found = new Map<string, MusicArtwork>()
  const checked = new Set<string>()
  const ask = [...new Map(artists.map((artist) => [artist.key, artist])).values()].slice(0, MAX_FANART_PHOTOS)
  const addons = deps.metadataAddons
  if (ask.length === 0 || !addons || !deps.metadataSettingsRepo) return { found, checked, enabled: false }
  const fanart = await enabledAddons(deps)
    .then((enabled) => enabled.targets.fanart ?? null)
    .catch(() => null)
  if (!fanart) return { found, checked, enabled: false }
  await Promise.all(
    ask.map(async (artist) => {
      try {
        const art = await addons.fanartArtist(fanart, artist.mbid)
        checked.add(artist.key)
        if (art?.photoUrl) found.set(artist.key, { imageUrl: art.photoUrl, thumbnailUrl: art.photoUrl })
      } catch (error) {
        if (deps.instanceSettingsRepo) await noteMetadataBusy(deps as Pick<Deps, 'instanceSettingsRepo'>, error, now)
      }
    }),
  )
  return { found, checked, enabled: true }
}

async function findArtwork<Q extends { key: string }>(
  deps: MusicArtworkDeps,
  queries: Q[],
  lookup: (provider: MusicArtworkProvider, queries: Q[]) => Promise<(MusicArtwork | null | undefined)[]>,
  options?: ArtworkReadOptions,
  boundedPreview = false,
): Promise<Map<string, MusicArtwork>> {
  const found = new Map<string, MusicArtwork>()
  const unique = [...new Map(queries.map((query) => [query.key, query])).values()]
  if (unique.length === 0) return found

  const now = options?.now ?? Date.now()
  const freshnessClock = options?.maxUnknown === undefined ? now : Number.NEGATIVE_INFINITY
  let { unknown } = await partitionKept(deps, unique, found, freshnessClock)
  if (options?.maxUnknown !== undefined) {
    const visible = new Set(unique.slice(0, options.maxUnknown).map(({ key }) => key))
    unknown = unknown.filter(({ key }) => visible.has(key))
  }
  if (unknown.length === 0) return found
  const lanes = boundedPreview ? undefined : deps.dispatchLanesRepo
  const release = await claimMetadataRead(lanes, 'music-artwork')
  if (!release) return found
  try {
    if (
      deps.instanceSettingsRepo &&
      (await metadataCooldownUntil({ instanceSettingsRepo: deps.instanceSettingsRepo }, Date.now())) !== null
    )
      return found
    if (lanes) {
      unknown = (await partitionKept(deps, unknown, found, freshnessClock)).unknown
      if (unknown.length === 0) return found
    }

    const readOptions = metadataReadOptions(options)
    if (!deps.musicArtwork || !(await addonSources(deps, 'deezer', readOptions))) return found
    try {
      const answers = await lookup(deps.musicArtwork, unknown)
      const toSave: MusicArtworkRecord[] = []
      unknown.forEach((query, index) => {
        const answer = answers[index]
        if (answer) {
          found.set(query.key, answer)
          toSave.push(foundRecord(query.key, answer, now))
        } else if (answer === null) {
          found.delete(query.key)
          toSave.push(missingRecord(query.key, now))
        }
      })
      if (deps.musicArtworkRepo && toSave.length > 0) await deps.musicArtworkRepo.save(toSave, now)
    } catch (error) {
      if (!options?.signal?.aborted) console.warn(`Music artwork could not be looked up: ${String(error)}`)
    }
    return found
  } finally {
    await release()
  }
}

async function partitionKept<Q extends { key: string }>(
  deps: MusicArtworkDeps,
  unique: Q[],
  found: Map<string, MusicArtwork>,
  now: number,
): Promise<{ unknown: Q[] }> {
  if (!deps.musicArtworkRepo) return { unknown: unique }
  const kept = await deps.musicArtworkRepo.find(unique.map((query) => query.key))
  const unknown: Q[] = []
  for (const query of unique) {
    const record = kept.get(query.key)
    if (record && record.expiresAt > now) {
      if (record.status === 'found' && record.imageUrl && record.thumbnailUrl) {
        found.set(query.key, { imageUrl: record.imageUrl, thumbnailUrl: record.thumbnailUrl })
      }
      continue
    }
    // Keep a stale found image as fallback in case the refresh cannot reach AirMeta.
    if (record?.status === 'found' && record.imageUrl && record.thumbnailUrl) {
      found.set(query.key, { imageUrl: record.imageUrl, thumbnailUrl: record.thumbnailUrl })
    }
    unknown.push(query)
  }
  return { unknown }
}

export function foundRecord(subjectKey: string, artwork: MusicArtwork, now: number): MusicArtworkRecord {
  return {
    subjectKey,
    status: 'found',
    imageUrl: artwork.imageUrl,
    thumbnailUrl: artwork.thumbnailUrl,
    checkedAt: now,
    expiresAt: now + ARTWORK_FOUND_TTL_MS,
  }
}

export function missingRecord(subjectKey: string, now: number): MusicArtworkRecord {
  return {
    subjectKey,
    status: 'missing',
    imageUrl: null,
    thumbnailUrl: null,
    checkedAt: now,
    expiresAt: now + ARTWORK_MISSING_RETRY_MS,
  }
}

function metadataReadOptions(options?: ArtworkReadOptions): MetadataReadOptions | undefined {
  return options?.signal || options?.onBusy ? { signal: options.signal, onBusy: options.onBusy } : undefined
}

/** A cover with Deezer's art in front, the Cover Art Archive's kept for the back. */
export function withDeezerCover(coverArt: MusicCoverArt, artwork: MusicArtwork | undefined): MusicCoverArt {
  return artwork ? { ...coverArt, frontUrl: artwork.imageUrl, frontThumbnailUrl: artwork.thumbnailUrl } : coverArt
}

/** What a catalogue item's cover is looked for under. */
export function itemQuery(item: MusicSearchItem): AlbumArtworkQuery | null {
  if (item.resourceType === 'recording') {
    if (!item.albumTitle || !item.releaseMbid) return null
    return { key: `musicbrainz:release:${item.releaseMbid}`, title: item.albumTitle, artist: item.artist }
  }
  return {
    key: item.mediaKey,
    title: item.title,
    artist: item.artist,
    ...(item.deezerAlbumId ? { deezerAlbumId: item.deezerAlbumId } : {}),
  }
}

async function withCovers<T extends MusicSearchItem>(
  deps: MusicArtworkDeps,
  items: T[],
  limit?: number,
  options?: ArtworkReadOptions,
): Promise<T[]> {
  const queries = items.slice(0, limit).map(itemQuery)
  const artwork = await findAlbumArtwork(
    deps,
    queries.filter((query): query is AlbumArtworkQuery => query !== null),
    limit !== undefined,
    options,
  )
  if (artwork.size === 0) return items
  return items.map((item, index) => {
    const key = queries[index]?.key
    return key ? { ...item, coverArt: withDeezerCover(item.coverArt, artwork.get(key)) } : item
  })
}

async function pageWithCovers<T extends MusicSearchItem>(
  deps: MusicArtworkDeps,
  page: ResourcePage<T>,
  limit?: number,
  options?: MetadataReadOptions,
): Promise<ResourcePage<T>> {
  return { ...page, results: await withCovers(deps, page.results, limit, options) }
}

/**
 * What a photo looked up by name alone is found under. A search result has no Deezer ids, and the
 * name's answer must not stand in for the artist page's, which reads the ids MusicBrainz links.
 */
const artistNameKey = (name: string) => `deezer:artist-name:${name.trim().toLowerCase()}`

/** Found artists with their photos, Deezer's looked up by name in one batch, else fanart.tv's. */
async function withArtistPhotos(
  deps: MusicArtworkDeps,
  artists: MusicArtistSearchItem[],
  limit?: number,
  options?: MetadataReadOptions,
) {
  const queries = artists.slice(0, limit).map((artist) => ({
    key: artistNameKey(artist.name),
    name: artist.name,
    mbid: parseMusicBrainzArtistKey(artist.mediaKey),
  }))
  // The palette resolves artwork with a single batch. Artist pages can read fanart.tv separately.
  const photos = await (limit === undefined
    ? findArtistPhotos(deps, queries)
    : findArtistArtwork(deps, queries, options, true))
  return artists.map((artist, index) => {
    if (limit !== undefined && index >= limit) return artist
    const photo = photos.get(artistNameKey(artist.name))
    return photo ? { ...artist, photoUrl: photo.thumbnailUrl } : artist
  })
}

/** Found songs with their album's Deezer cover in front of the Cover Art Archive's, in one batch. */
async function withSongCovers(
  deps: MusicArtworkDeps,
  songs: MusicSongSearchItem[],
  limit?: number,
  options?: MetadataReadOptions,
) {
  const queries = songs
    .slice(0, limit)
    .flatMap((song): AlbumArtworkQuery[] =>
      song.album ? [{ key: song.album.mediaKey, title: song.album.title, artist: song.artists[0] ?? null }] : [],
    )
  const covers = await findAlbumArtwork(deps, queries, limit !== undefined, options)
  return songs.map((song, index) => {
    if (limit !== undefined && index >= limit) return song
    const cover = song.album && covers.get(song.album.mediaKey)
    return cover ? { ...song, coverUrl: cover.thumbnailUrl } : song
  })
}

/**
 * The music catalogue with Deezer's official covers in front of the Cover Art Archive's, on every
 * album it returns: search, discovery, an album, and an artist's albums. An album Deezer does
 * not have keeps its Cover Art Archive cover. Found artists get their photo (Deezer's, else fanart.tv's), and found songs
 * the cover of the album they are filed under, by the same rules.
 */
export function withMusicArtwork(provider: MusicProvider, deps: MusicArtworkDeps): MusicProvider {
  return {
    ...provider,
    search: async (source, input, limit, options) =>
      pageWithCovers(deps, await provider.search(source, input), limit, options),
    searchArtists: async (source, query, limit, options) =>
      withArtistPhotos(deps, await provider.searchArtists(source, query), limit, options),
    searchSongs: async (source, query, limit, options) =>
      withSongCovers(deps, await provider.searchSongs(source, query), limit, options),
    discover: async (source, input) => pageWithCovers(deps, await provider.discover(source, input)),
    async details(source, mediaKey) {
      const album = await provider.details(source, mediaKey)
      return (await withCovers(deps, [album]))[0] ?? album
    },
    async album(source, mediaKey) {
      const album = await provider.album(source, mediaKey)
      return (await withCovers(deps, [album]))[0] ?? album
    },
  }
}
