import type {
  MetadataCloud,
  MetadataRead,
  MetadataReadResult,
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

function deezerArt(track: DeezerTrack | undefined, exact: boolean): Art | null {
  if (!track?.album) return null
  const imageUrl = realImage(track.album.cover_xl) ?? realImage(track.album.cover_big)
  // A song found only by a looser search may sit on another album, so it gives no album title.
  return {
    albumTitle: exact ? (track.album.title ?? null) : null,
    imageUrl,
    thumbnailUrl: realImage(track.album.cover_big) ?? imageUrl,
  }
}

function appleArt(song: AppleSong | undefined): Art | null {
  const imageUrl = artworkAt(song?.artworkUrl100, 1000)
  return imageUrl ? { imageUrl, thumbnailUrl: artworkAt(song?.artworkUrl100, 400) } : null
}

/**
 * Each song with its cover and, when Deezer has the very song, its album: the cover of the same
 * song on the country's Apple Music chart first, then Deezer's by an exact search on the artist
 * and title, then by a plain one for songs Deezer names in another script or language.
 */
async function withArtwork(
  cloud: Pick<MetadataCloud, 'batch'>,
  items: MusicChartItem[],
  apple: AppleSong[],
): Promise<MusicChartItem[]> {
  const exact = await cloud.batch(items.map(exactSearch)).catch(() => [])
  let found = items.map((item, index) =>
    withArt(
      withArt(item, appleArt(appleMatch(item, apple))),
      deezerArt(exactMatch(item, tracksIn(exact[index])), true),
    ),
  )
  const bare = found.filter((item) => !item.thumbnailUrl)
  if (bare.length === 0) return found
  const loose = await cloud.batch(bare.map(looseSearch)).catch(() => [])
  found = found.map((item) => {
    const index = bare.indexOf(item)
    return index < 0 ? item : withArt(item, deezerArt(looseMatch(item, tracksIn(loose[index])), false))
  })
  return found
}

/**
 * Spotify's daily song chart of a country from kworb.net, read through AirMeta's batch endpoint. The
 * chart names no albums and has no art, so each song on the page is looked up on Apple Music's chart
 * of the country and on Deezer, as far as each may be read.
 */
export function createKworbCharts(cloud: Pick<MetadataCloud, 'batch'>): SpotifyChartProvider {
  return {
    async chart({ country, page, pageSize, withDeezer, withAppleMusic }: SpotifyChartQuery) {
      // Apple builds a chart slowly the first time it is asked for: read it apart, so it never holds the chart up.
      const [[result], [apple]] = await Promise.all([
        cloud.batch([{ provider: 'kworb', path: `spotify/country/${country}_daily.html` }]),
        withAppleMusic ? cloud.batch([appleSongs(country)]).catch(() => []) : Promise.resolve([]),
      ])
      const items = toEntries(result)
        .map(toKworbChartItem)
        .filter((item): item is MusicChartItem => item !== null)
      let results = items.slice((page - 1) * pageSize, page * pageSize)
      const songs = appleSongsIn(apple)
      if (withDeezer && results.length > 0) results = await withArtwork(cloud, results, songs)
      else results = results.map((item) => withArt(item, appleArt(appleMatch(item, songs))))
      return {
        results,
        page,
        totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
        totalResults: items.length,
      }
    },
  }
}
