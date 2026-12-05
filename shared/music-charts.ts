/** Music charts served by Music → Discover and kept as snapshots in D1. */
export const MUSIC_CHART_IDS = [
  'albums-top',
  'songs-top',
  'artists-top',
  'albums-new',
  'albums-country',
  'songs-country',
  'songs-spotify',
] as const

export type MusicChartId = (typeof MUSIC_CHART_IDS)[number]

/**
 * The Deezer genres Music → Discover browses, by Deezer's genre id. The key names the genre in
 * the app's copy; 0 is every genre.
 */
export const MUSIC_CHART_GENRES = [
  { id: 132, key: 'pop' },
  { id: 116, key: 'hip-hop' },
  { id: 152, key: 'rock' },
  { id: 165, key: 'rnb' },
  { id: 106, key: 'electro' },
  { id: 113, key: 'dance' },
  { id: 85, key: 'alternative' },
  { id: 16, key: 'asian' },
  { id: 129, key: 'jazz' },
  { id: 98, key: 'classical' },
  { id: 464, key: 'metal' },
  { id: 169, key: 'soul' },
  { id: 466, key: 'folk' },
  { id: 84, key: 'country' },
  { id: 197, key: 'latin' },
  { id: 153, key: 'blues' },
  { id: 144, key: 'reggae' },
  { id: 173, key: 'soundtrack' },
] as const

export type MusicChartGenreKey = (typeof MUSIC_CHART_GENRES)[number]['key']

export const MUSIC_CHART_GENRE_IDS: readonly number[] = MUSIC_CHART_GENRES.map((genre) => genre.id)

/**
 * The countries Music → Discover shows Apple Music's charts for, by the storefront's two-letter
 * code. The app names each one in the reader's language.
 */
export const MUSIC_CHART_COUNTRIES = [
  'cn',
  'tw',
  'hk',
  'jp',
  'kr',
  'sg',
  'th',
  'us',
  'gb',
  'ca',
  'au',
  'de',
  'fr',
  'es',
  'it',
  'nl',
  'se',
  'br',
  'mx',
  'in',
] as const

export type MusicChartCountry = (typeof MUSIC_CHART_COUNTRIES)[number]

/** The countries among them that Spotify charts, read from kworb.net; Spotify is not in mainland China. */
export const SPOTIFY_CHART_COUNTRIES: readonly MusicChartCountry[] = MUSIC_CHART_COUNTRIES.filter(
  (country) => country !== 'cn',
)

/** The genres each view shows a rail of. */
export const MUSIC_DISCOVER_RAIL_GENRES: Record<'all' | 'albums' | 'songs' | 'artists', readonly MusicChartGenreKey[]> =
  {
    all: ['pop', 'hip-hop', 'rock', 'rnb'],
    albums: ['pop', 'hip-hop', 'rock', 'rnb', 'electro', 'asian', 'jazz', 'classical'],
    songs: ['pop', 'hip-hop', 'rock', 'rnb', 'electro', 'dance'],
    artists: ['pop', 'hip-hop', 'rock', 'rnb', 'electro', 'asian'],
  }
