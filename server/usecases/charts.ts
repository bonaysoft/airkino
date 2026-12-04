export const chartDefinitions = [
  {
    id: 'screen-trending',
    title: 'Trending movies and series',
    itemTypes: ['movie', 'series'],
    periods: ['day', 'week'],
    defaultPeriod: 'day',
    source: 'tmdb',
  },
  { id: 'movies-popular', title: 'Popular movies', itemTypes: ['movie'], periods: [], source: 'tmdb' },
  { id: 'series-popular', title: 'Popular series', itemTypes: ['series'], periods: [], source: 'tmdb' },
  {
    id: 'books-trending',
    title: 'Trending books',
    itemTypes: ['book'],
    periods: ['day', 'week', 'month', 'year'],
    defaultPeriod: 'day',
    source: 'openlibrary',
  },
  {
    id: 'album-editions-popular',
    title: 'Most listened album editions',
    itemTypes: ['album-edition'],
    periods: ['week', 'month', 'year', 'all'],
    defaultPeriod: 'all',
    source: 'listenbrainz',
  },
  {
    id: 'recordings-popular',
    title: 'Most listened recordings',
    itemTypes: ['recording'],
    periods: ['week', 'month', 'year', 'all'],
    defaultPeriod: 'all',
    source: 'listenbrainz',
  },
  { id: 'albums-top', title: 'Top albums', itemTypes: ['album'], periods: [], genres: true, source: 'deezer' },
  { id: 'songs-top', title: 'Top songs', itemTypes: ['song'], periods: [], genres: true, source: 'deezer' },
  { id: 'artists-top', title: 'Top artists', itemTypes: ['artist'], periods: [], genres: true, source: 'deezer' },
  { id: 'albums-new', title: 'New releases', itemTypes: ['album'], periods: [], source: 'deezer' },
] as const

export type ChartId = (typeof chartDefinitions)[number]['id']
