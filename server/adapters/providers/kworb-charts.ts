import type {
  MetadataCloud,
  MetadataRead,
  MetadataReadResult,
  MusicArtwork,
  SpotifyChartProvider,
  SpotifyChartQuery,
} from '@server/usecases/ports'
import { MusicProviderError } from '@server/usecases/ports'
import { musicSearchTitle, sameMusicName } from '@shared/music-names'
import type { MusicChartItem } from '@shared/types'
import { artworkAt } from './apple-music-charts'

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
  album?: { cover_big?: string; cover_xl?: string }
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

/** A version of a song other than the song itself, which a loose match passes over. */
const OTHER_VERSION = /\b(remix|slowed|sped up|reverb|karaoke|instrumental|cover|acoustic|live|inst\.?)\b|カラオケ/i

function trackSearch(q: string): MetadataRead {
  return { provider: 'deezer', path: `search/track?${new URLSearchParams({ q, limit: '5' })}` }
}

/** An exact search on the song's artist and title. */
const exactSearch = (item: MusicChartItem) =>
  trackSearch(`artist:${quoted(item.artist ?? '')} track:${quoted(musicSearchTitle(item.title))}`)

/** A plain search on the artist and title, for a song Deezer names in another script or language. */
const looseSearch = (item: MusicChartItem) => trackSearch(`${item.artist} ${musicSearchTitle(item.title)}`)

function tracksIn(result: MetadataReadResult | undefined): DeezerTrack[] {
  const found = result?.status === 200 ? (result.body as { data?: unknown } | null)?.data : undefined
  return Array.isArray(found) ? (found as DeezerTrack[]) : []
}

/** The same song by the same artist among Deezer's tracks. */
const exactMatch = (item: MusicChartItem, tracks: DeezerTrack[]) =>
  tracks.find((track) => sameMusicName(track.title, item.title) && sameMusicName(track.artist?.name, item.artist))

/** Deezer's best guess by the same artist that is not another version of a song. */
const looseMatch = (item: MusicChartItem, tracks: DeezerTrack[]) =>
  tracks.find((track) => sameMusicName(track.artist?.name, item.artist) && !OTHER_VERSION.test(track.title ?? ''))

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

/** The song on Apple's chart with the same title, by the same artist or the only one of that title. */
function appleMatch(item: MusicChartItem, songs: AppleSong[]): AppleSong | undefined {
  const titled = songs.filter((song) => sameMusicName(song.name, item.title))
  return (
    titled.find((song) => sameMusicName(song.artistName, item.artist)) ?? (titled.length === 1 ? titled[0] : undefined)
  )
}

function deezerCover(track: DeezerTrack | undefined): MusicArtwork | null {
  const imageUrl = realImage(track?.album?.cover_xl) ?? realImage(track?.album?.cover_big)
  if (!imageUrl) return null
  return { imageUrl, thumbnailUrl: realImage(track?.album?.cover_big) ?? imageUrl }
}

/** The cover of the same song on the country's Apple Music chart. */
function withAppleCover(item: MusicChartItem, songs: AppleSong[]): MusicChartItem {
  const art = appleMatch(item, songs)?.artworkUrl100
  const imageUrl = artworkAt(art, 1000)
  return imageUrl ? { ...item, imageUrl, thumbnailUrl: artworkAt(art, 400) } : item
}

/**
 * Deezer's cover of each song: by an exact search on the artist and title, then by a plain one for
 * the songs Deezer names in another script or language. A song whose search could not be made has
 * no answer, so it is asked again next time.
 */
async function deezerCovers(
  cloud: Pick<MetadataCloud, 'batch'>,
  songs: MusicChartItem[],
): Promise<(MusicArtwork | null | undefined)[]> {
  if (songs.length === 0) return []
  const exact = await cloud.batch(songs.map(exactSearch)).catch(() => null)
  if (!exact) return songs.map(() => undefined)
  const covers: (MusicArtwork | null | undefined)[] = songs.map((song, index) =>
    deezerCover(exactMatch(song, tracksIn(exact[index]))),
  )
  const bare = covers.flatMap((found, index) => (found ? [] : [index]))
  if (bare.length === 0) return covers
  const loose = await cloud.batch(bare.map((index) => looseSearch(songs[index] as MusicChartItem))).catch(() => null)
  bare.forEach((songIndex, index) => {
    covers[songIndex] = loose
      ? deezerCover(looseMatch(songs[songIndex] as MusicChartItem, tracksIn(loose[index])))
      : undefined
  })
  return covers
}

/**
 * Spotify's daily song chart of a country from kworb.net, read through AirMeta's batch endpoint. The
 * chart names no albums and has no art: songs take their cover from the same song on Apple Music's
 * chart of the country, and the rest are looked up on Deezer when asked.
 */
export function createKworbCharts(cloud: Pick<MetadataCloud, 'batch'>): SpotifyChartProvider {
  return {
    async chart({ country, page, pageSize, withAppleMusic }: SpotifyChartQuery) {
      // Apple builds a chart slowly the first time it is asked for: read it apart, so it never holds the chart up.
      const [[result], [apple]] = await Promise.all([
        cloud.batch([{ provider: 'kworb', path: `spotify/country/${country}_daily.html` }]),
        withAppleMusic ? cloud.batch([appleSongs(country)]).catch(() => []) : Promise.resolve([]),
      ])
      const items = toEntries(result)
        .map(toKworbChartItem)
        .filter((item): item is MusicChartItem => item !== null)
      const songs = appleSongsIn(apple)
      return {
        results: items.slice((page - 1) * pageSize, page * pageSize).map((item) => withAppleCover(item, songs)),
        page,
        totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
        totalResults: items.length,
      }
    },
    deezerCovers: (songs) => deezerCovers(cloud, songs),
  }
}
