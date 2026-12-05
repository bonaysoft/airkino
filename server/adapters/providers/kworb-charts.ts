import type {
  MetadataCloud,
  MetadataRead,
  MetadataReadResult,
  SpotifyChartProvider,
  SpotifyChartQuery,
  SpotifySongCoverQuery,
} from '@server/usecases/ports'
import { MusicProviderError } from '@server/usecases/ports'
import { MetadataBusyError } from '@server/usecases/resource-errors'
import { musicSearchTitle, sameMusicName } from '@shared/music-names'
import type { MusicChartItem } from '@shared/types'
import { artworkAt } from '../gateways/airmeta-music-charts'

/** One song on a kworb.net Spotify chart, as AirMeta serves the page. */
interface KworbEntry {
  rank?: number
  move?: number | null
  entry?: 'new' | 'returning' | null
  trackId?: string
  title?: string
  artists?: { name?: string }[]
  periods?: number
  peak?: number
  streams?: number | null
}

interface DeezerTrack {
  title?: string
  artist?: { name?: string }
  album?: { title?: string; cover_big?: string; cover_xl?: string }
}

/** Deezer marks an album without art with an empty image hash: `/images/cover//`. */
const realImage = (url: string | undefined) => (url && !/\/images\/cover\/\//.test(url) ? url : null)

/** A phrase for Deezer's advanced search, which cannot carry a double quote. */
const quoted = (value: string) => `"${value.replaceAll('"', ' ').trim()}"`

/** One song on the chart as a chart item, or null when it lacks a track id, a title or an artist. */
export function toKworbChartItem(entry: KworbEntry): MusicChartItem | null {
  const artist = entry.artists?.find((candidate) => candidate.name)?.name
  if (!entry.trackId || !entry.title || !artist || typeof entry.rank !== 'number') return null
  return {
    mediaKey: `kworb:track:${entry.trackId}`,
    provider: 'kworb',
    resourceType: 'track',
    pageKey: `spotify:track:${entry.trackId}`,
    title: entry.title,
    artist,
    albumTitle: null,
    releaseType: null,
    releaseDate: null,
    explicit: false,
    imageUrl: null,
    thumbnailUrl: null,
    standing: {
      move: typeof entry.move === 'number' ? entry.move : null,
      entry: entry.entry === 'new' || entry.entry === 'returning' ? entry.entry : null,
      days: entry.periods ?? 1,
      peak: entry.peak ?? entry.rank,
      streams: typeof entry.streams === 'number' ? entry.streams : null,
    },
  }
}

function toEntries(result: MetadataReadResult | undefined): KworbEntry[] {
  if (result?.retryAfterSeconds !== undefined) throw new MetadataBusyError(result.retryAfterSeconds)
  const entries = (result?.body as { entries?: unknown } | null | undefined)?.entries
  if (result?.status !== 200 || !Array.isArray(entries)) {
    throw new MusicProviderError(
      `kworb.net chart could not be read (${result?.status ?? 'no answer'})`,
      result?.status === 429 ? 429 : 502,
      'KWORB_FAILED',
    )
  }
  return entries as KworbEntry[]
}

function trackSearch(q: string): MetadataRead {
  return { provider: 'deezer', path: `search/track?${new URLSearchParams({ q, limit: '5' })}` }
}

/** An exact search on the song's artist and title. */
const exactSearch = (item: MusicChartItem) =>
  trackSearch(`artist:${quoted(item.artist ?? '')} track:${quoted(musicSearchTitle(item.title))}`)

function tracksIn(result: MetadataReadResult | undefined): DeezerTrack[] {
  const found = result?.status === 200 ? (result.body as { data?: unknown } | null)?.data : undefined
  return Array.isArray(found) ? (found as DeezerTrack[]) : []
}

/** The same song by the same artist among Deezer's tracks. */
const exactMatch = (item: MusicChartItem, tracks: DeezerTrack[]) =>
  tracks.find((track) => sameMusicName(track.title, item.title) && sameMusicName(track.artist?.name, item.artist))

interface AppleSong {
  name?: string
  artistName?: string
  artworkUrl100?: string
}

/** The country's Apple Music song chart, which names songs in the same language as Spotify's. */
const appleSongs = (country: string): MetadataRead => ({
  provider: 'applemusic',
  path: `${country}/music/most-played/100/songs.json`,
})

function appleSongsIn(result: MetadataReadResult | undefined): AppleSong[] {
  const found = result?.status === 200 ? (result.body as { feed?: { results?: unknown } } | null)?.feed?.results : []
  return Array.isArray(found) ? (found as AppleSong[]) : []
}

/** The song on Apple's chart with the same title by the same artist. */
/** Whether a name is written in Latin letters only, so two such names can be compared. */
const latinName = (name: string | null | undefined) => !/[^\P{L}\p{Script=Latin}]/u.test(name ?? '')

/**
 * The song on Apple's chart with the same title by the same artist. When Apple writes the artist
 * in another script than kworb (Stefanie Sun, 孫燕姿), the names cannot be compared, so the only
 * song of that title on the same country's chart stands in for it.
 */
function appleMatch(item: MusicChartItem, songs: AppleSong[]): AppleSong | undefined {
  const titled = songs.filter((song) => sameMusicName(song.name, item.title))
  const same = titled.find((song) => sameMusicName(song.artistName, item.artist))
  if (same || titled.length !== 1) return same
  const [only] = titled
  return only && latinName(only.artistName) !== latinName(item.artist) ? only : undefined
}

interface Art {
  albumTitle?: string | null
  imageUrl: string | null
  thumbnailUrl: string | null
}

/** The song with this art; an album title is kept only from a match on the very song. */
function withArt(item: MusicChartItem, art: Art | null): MusicChartItem {
  if (!art) return item
  return {
    ...item,
    albumTitle: art.albumTitle ?? item.albumTitle,
    imageUrl: item.imageUrl ?? art.imageUrl,
    thumbnailUrl: item.thumbnailUrl ?? art.thumbnailUrl,
  }
}

function deezerArt(track: DeezerTrack | undefined): Art | null {
  if (!track?.album) return null
  const imageUrl = realImage(track.album.cover_xl) ?? realImage(track.album.cover_big)
  return { albumTitle: track.album.title ?? null, imageUrl, thumbnailUrl: realImage(track.album.cover_big) ?? imageUrl }
}

function appleArt(song: AppleSong | undefined): Art | null {
  const imageUrl = artworkAt(song?.artworkUrl100, 1000)
  return imageUrl ? { imageUrl, thumbnailUrl: artworkAt(song?.artworkUrl100, 400) } : null
}

/** The Cover Art Archive's front of a release group, which the archive answers with a redirect to the image. */
const ARCHIVE = 'https://coverartarchive.org/release-group'
const archiveIndex = (releaseGroup: string): MetadataRead => ({
  provider: 'coverartarchive',
  path: `release-group/${releaseGroup}`,
})

function archiveArt(releaseGroup: string): Art {
  return { imageUrl: `${ARCHIVE}/${releaseGroup}/front`, thumbnailUrl: `${ARCHIVE}/${releaseGroup}/front-500` }
}

async function artworkBatch(cloud: Pick<MetadataCloud, 'batch'>, reads: MetadataRead[]) {
  const results = await cloud.batch(reads).catch((error: unknown) => {
    if (error instanceof MetadataBusyError) throw error
    return []
  })
  const retryAfter = Math.max(0, ...results.map((result) => result.retryAfterSeconds ?? 0))
  if (retryAfter > 0) throw new MetadataBusyError(retryAfter)
  return results
}

/** Whether the archive holds art for each release group: it redirects to the index when it does. */
async function archived(cloud: Pick<MetadataCloud, 'batch'>, releaseGroups: string[]): Promise<Set<string>> {
  if (releaseGroups.length === 0) return new Set()
  const results = await artworkBatch(cloud, releaseGroups.map(archiveIndex))
  return new Set(
    releaseGroups.filter((_, index) => {
      const status = results[index]?.status ?? 0
      return status === 200 || (status >= 300 && status < 400)
    }),
  )
}

/**
 * Spotify's daily song chart of a country from kworb.net, read through AirMeta's batch endpoint. The
 * chart names no albums and has no art, so a song's cover is its MusicBrainz album's on the Cover
 * Art Archive, else the very song's on the country's Apple Music chart, else on Deezer by an exact
 * search on its artist and title, as far as each may be read.
 */
export function createKworbCharts(cloud: Pick<MetadataCloud, 'batch'>): SpotifyChartProvider {
  return {
    async chart({ country, page, pageSize }: SpotifyChartQuery) {
      const [result] = await cloud.batch([{ provider: 'kworb', path: `spotify/country/${country}_daily.html` }])
      const items = toEntries(result)
        .map(toKworbChartItem)
        .filter((item): item is MusicChartItem => item !== null)
      return {
        results: items.slice((page - 1) * pageSize, page * pageSize),
        page,
        totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
        totalResults: items.length,
      }
    },

    async covers({ country, songs, withDeezer, withAppleMusic }: SpotifySongCoverQuery) {
      const groups = [...new Set(songs.flatMap((song) => (song.releaseGroup ? [song.releaseGroup] : [])))]
      const [held, [apple]] = await Promise.all([
        archived(cloud, groups),
        withAppleMusic ? artworkBatch(cloud, [appleSongs(country)]) : Promise.resolve([]),
      ])
      const charted = appleSongsIn(apple)
      let found = songs.map(({ item, releaseGroup }) =>
        releaseGroup && held.has(releaseGroup)
          ? withArt(item, archiveArt(releaseGroup))
          : withArt(item, appleArt(appleMatch(item, charted))),
      )
      const bare = found.filter((item) => !item.thumbnailUrl)
      if (!withDeezer || bare.length === 0) return found
      const exact = await artworkBatch(cloud, bare.map(exactSearch))
      found = found.map((item) => {
        const index = bare.indexOf(item)
        return index < 0 ? item : withArt(item, deezerArt(exactMatch(item, tracksIn(exact[index]))))
      })
      return found
    },
  }
}
