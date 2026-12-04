import type { MusicAlbumSearchItem, MusicCoverArt, MusicSearchItem, ResourcePage } from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import type { AlbumArtworkQuery, ArtistArtworkQuery, MusicArtwork, MusicArtworkRecord, MusicProvider } from './ports'

const DAY_MS = 24 * 60 * 60 * 1000
// A match is kept a month; an album Deezer did not have is looked for again after a week.
const FOUND_TTL_MS = 30 * DAY_MS
const MISSED_TTL_MS = 7 * DAY_MS
// One page looks up at most this many albums or artists it has not seen; the rest are looked up
// when they are seen again, so one page never spends AirMeta's whole budget.
const MAX_LOOKUPS = 48

export type MusicArtworkDeps = Partial<Pick<Deps, 'metadataCloud' | 'musicArtwork' | 'musicArtworkRepo'>>

/** The Deezer covers of these albums, by key: from the cache, or looked up when AirMeta lists Deezer. */
export function findAlbumArtwork(
  deps: MusicArtworkDeps,
  albums: AlbumArtworkQuery[],
  now = Date.now(),
): Promise<Map<string, MusicArtwork>> {
  const provider = deps.musicArtwork
  return findArtwork(deps, albums, provider && ((queries) => provider.albumCovers(queries)), now)
}

/** The Deezer photos of these artists, by key, likewise. */
export function findArtistArtwork(
  deps: MusicArtworkDeps,
  artists: ArtistArtworkQuery[],
  now = Date.now(),
): Promise<Map<string, MusicArtwork>> {
  const provider = deps.musicArtwork
  return findArtwork(deps, artists, provider && ((queries) => provider.artistPhotos(queries)), now)
}

/** Deezer's answer for each query: null when it has nothing, undefined when it could not be asked. */
type ArtworkLookup<Q> = (queries: Q[]) => Promise<(MusicArtwork | null | undefined)[]>

/**
 * The art kept under each query's key, with the missing and stale ones looked up through `lookup`
 * and kept, while Deezer may be read.
 */
export async function findArtwork<Q extends { key: string }>(
  deps: MusicArtworkDeps,
  queries: Q[],
  lookup: ArtworkLookup<Q> | undefined,
  now = Date.now(),
): Promise<Map<string, MusicArtwork>> {
  const found = new Map<string, MusicArtwork>()
  const repo = deps.musicArtworkRepo
  if (!repo || queries.length === 0) return found
  const unique = [...new Map(queries.map((query) => [query.key, query])).values()]
  const cached = await repo.find(unique.map((query) => query.key)).catch(() => new Map<string, MusicArtworkRecord>())
  const stale: Q[] = []
  for (const query of unique) {
    const record = cached.get(query.key)
    const artwork = record && toArtwork(record)
    if (artwork) found.set(query.key, artwork)
    if (!record || now - record.checkedAt > (artwork ? FOUND_TTL_MS : MISSED_TTL_MS)) stale.push(query)
  }
  const ask = stale.slice(0, MAX_LOOKUPS)
  if (ask.length === 0 || !lookup || !(await addonSources(deps, 'deezer'))) return found

  let answers: (MusicArtwork | null | undefined)[]
  try {
    answers = await lookup(ask)
  } catch (error) {
    console.warn(`Music artwork could not be looked up: ${String(error)}`)
    return found
  }
  const records: MusicArtworkRecord[] = []
  ask.forEach((query, index) => {
    const answer = answers[index]
    if (answer === undefined) return
    records.push({
      key: query.key,
      imageUrl: answer?.imageUrl ?? null,
      thumbnailUrl: answer?.thumbnailUrl ?? null,
      checkedAt: now,
    })
    if (answer) found.set(query.key, answer)
  })
  await repo.save(records).catch((error) => console.warn(`Music artwork could not be kept: ${String(error)}`))
  return found
}

function toArtwork(record: MusicArtworkRecord): MusicArtwork | null {
  return record.imageUrl ? { imageUrl: record.imageUrl, thumbnailUrl: record.thumbnailUrl ?? record.imageUrl } : null
}

/** A cover with Deezer's art in front, the Cover Art Archive's kept for the back. */
export function withDeezerCover(coverArt: MusicCoverArt, artwork: MusicArtwork | undefined): MusicCoverArt {
  return artwork ? { ...coverArt, frontUrl: artwork.imageUrl, frontThumbnailUrl: artwork.thumbnailUrl } : coverArt
}

/** What a catalogue item's cover is looked for and kept under. */
function itemQuery(item: MusicSearchItem): AlbumArtworkQuery | null {
  if (item.resourceType === 'recording') {
    if (!item.albumTitle || !item.releaseMbid) return null
    return { key: `musicbrainz:release:${item.releaseMbid}`, title: item.albumTitle, artist: item.artist }
  }
  return { key: item.mediaKey, title: item.title, artist: item.artist }
}

async function withCovers<T extends MusicSearchItem>(deps: MusicArtworkDeps, items: T[]): Promise<T[]> {
  const queries = items.map(itemQuery)
  const artwork = await findAlbumArtwork(
    deps,
    queries.filter((query): query is AlbumArtworkQuery => query !== null),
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
): Promise<ResourcePage<T>> {
  return { ...page, results: await withCovers(deps, page.results) }
}

/**
 * The music catalogue with Deezer's official covers in front of the Cover Art Archive's, on every
 * album it returns: search, discovery, an album, and an artist's albums. An album Deezer does
 * not have keeps its Cover Art Archive cover.
 */
export function withMusicArtwork(provider: MusicProvider, deps: MusicArtworkDeps): MusicProvider {
  return {
    ...provider,
    search: async (source, input) => pageWithCovers(deps, await provider.search(source, input)),
    discover: async (source, input) => pageWithCovers(deps, await provider.discover(source, input)),
    async details(source, mediaKey) {
      const album = await provider.details(source, mediaKey)
      return (await withCovers(deps, [album]))[0] ?? album
    },
    async artist(source, mediaKey) {
      const artist = await provider.artist(source, mediaKey)
      return { ...artist, albums: await withCovers<MusicAlbumSearchItem>(deps, artist.albums) }
    },
  }
}
