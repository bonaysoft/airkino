import { musicSearchTitle, sameMusicName } from '@shared/music-names'
import type { MusicAlbumSearchItem, MusicChartItem, MusicReleaseType, MusicSongSearchItem } from '@shared/types'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useSearchParams } from 'react-router'
import { MusicHeader, musicTabPaths } from '@/components/music/music-chrome'
import { albumPath, artistPath } from '@/components/music/music-format'
import { EmptyList } from '@/components/title/films-chrome'
import { searchMusicAlbums, searchMusicArtists, searchMusicSongs } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

const RELEASE_TYPES: readonly MusicReleaseType[] = ['album', 'single', 'ep']

/**
 * Where a chart entry opens: the page that finds its MusicBrainz album or artist. A song opens its
 * album; one whose chart does not name the album is looked up as a song.
 */
export function chartItemPath(item: MusicChartItem): string {
  const artist = item.artist ?? ''
  let query: Record<string, string>
  if (item.resourceType === 'artist') query = { type: 'artist', name: item.title }
  else if (item.resourceType === 'track' && !item.albumTitle) query = { type: 'song', title: item.title, artist }
  else
    query = {
      type: 'album',
      title: item.albumTitle ?? item.title,
      artist,
      ...(item.releaseType ? { release: item.releaseType } : {}),
    }
  return `/music/open?${new URLSearchParams(query)}`
}

/** The album with this title by this artist, else the only album with this title. */
export function pickAlbum(found: MusicAlbumSearchItem[], title: string, artist: string): MusicAlbumSearchItem | null {
  const titled = found.filter((album) => sameMusicName(album.title, title))
  return titled.find((album) => sameMusicName(album.artist, artist)) ?? (titled.length === 1 ? titled[0] : null) ?? null
}

/** The album that files this song by this artist. */
export function pickSongAlbum(found: MusicSongSearchItem[], title: string, artist: string): string | null {
  const song = found.find(
    (candidate) =>
      candidate.album &&
      sameMusicName(candidate.title, title) &&
      candidate.artists.some((name) => sameMusicName(name, artist)),
  )
  return song?.album?.mediaKey ?? null
}

/**
 * The MusicBrainz page of an album, song or artist named on a chart: a song opens the album that
 * files it, else a single of its name; an album is looked for as each kind of release in turn.
 */
async function findMatch(params: URLSearchParams): Promise<string | null> {
  if (params.get('type') === 'song') {
    const title = params.get('title') ?? ''
    const artist = params.get('artist') ?? ''
    if (!title || !artist) return null
    const album = pickSongAlbum(await searchMusicSongs(musicSearchTitle(title)), title, artist)
    if (album) return albumPath(album)
    params.set('release', 'single')
  }
  if (params.get('type') === 'artist') {
    const name = params.get('name') ?? ''
    const artists = name ? await searchMusicArtists(name) : []
    const artist = artists.find((candidate) => sameMusicName(candidate.name, name)) ?? artists[0]
    return artist ? artistPath(artist.mediaKey) : null
  }
  const title = params.get('title') ?? ''
  const artist = params.get('artist') ?? ''
  if (!title || !artist) return null
  const first = RELEASE_TYPES.find((type) => type === params.get('release')) ?? 'album'
  for (const releaseType of [first, ...RELEASE_TYPES.filter((type) => type !== first)]) {
    const page = await searchMusicAlbums({ artist, title: musicSearchTitle(title), releaseType, page: 1, pageSize: 10 })
    const album = pickAlbum(page.results, title, artist)
    if (album) return albumPath(album.mediaKey)
  }
  return null
}

/** Music › open: finds a chart entry on MusicBrainz and goes to its page, or says it cannot. */
export function MusicChartOpenPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const key = params.toString()
  const match = useQuery({
    queryKey: queryKeys.music.chartMatch(key),
    queryFn: () => findMatch(new URLSearchParams(key)),
    staleTime: Number.POSITIVE_INFINITY,
  })
  if (match.data) return <Navigate to={match.data} replace />
  return (
    <>
      <MusicHeader tab="discover" />
      {match.isPending ? (
        <EmptyList>{t('musicOpening')}</EmptyList>
      ) : (
        <EmptyList
          action={
            <Link to={musicTabPaths.discover} className="font-semibold text-[14px] text-ink underline">
              {t('musicOpenBack')}
            </Link>
          }
        >
          {match.error ? t('musicDiscoverFailed') : t('musicOpenNoMatch')}
        </EmptyList>
      )}
    </>
  )
}
