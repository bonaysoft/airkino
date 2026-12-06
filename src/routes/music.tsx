import type { LibraryAlbum, LibraryTrack } from '@shared/types/library'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useSearchParams } from 'react-router'
import { FollowedGrid } from '@/components/follows/followed-grid'
import {
  AlbumCard,
  AlbumGrid,
  AlbumGridSkeleton,
  ArtistCard,
  MusicHeader,
  musicTabPaths,
  TrackRow,
  TrackTableHead,
} from '@/components/music/music-chrome'
import { albumPath, artistPath, formatLabel, songPath } from '@/components/music/music-format'
import { EmptyList, FilterBar, FilterMenu, Segments } from '@/components/title/films-chrome'
import { Skeleton } from '@/components/ui/skeleton'
import { useMusicPlayer } from '@/contexts/music-player'
import {
  libraryTrackFavorite,
  useFavoriteSongs,
  useImportedPlaylists,
  useLibraryAlbums,
  useLibraryArtists,
  useLibraryTracks,
  useSavedAlbums,
} from '@/hooks/use-music-queries'
import { useSubscriptions } from '@/hooks/use-subscription-queries'
import { getLibraryAlbum } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

const LIBRARY_VIEWS = ['albums', 'artists', 'songs'] as const
const LIBRARY_SORTS = ['added', 'title', 'artist'] as const
type LibrarySort = (typeof LIBRARY_SORTS)[number]

/** Plays an album the drive holds from its first track. */
export function usePlayAlbum() {
  const queryClient = useQueryClient()
  const player = useMusicPlayer()
  return async (albumKey: string, options?: { shuffle?: boolean }) => {
    const album = await queryClient.fetchQuery({
      queryKey: queryKeys.music.drive.album(albumKey),
      queryFn: () => getLibraryAlbum(albumKey),
    })
    if (album) player.play(album.tracks, 0, options)
  }
}

/**
 * Music → Library (music.html): what the drive holds, as albums, artists or songs. Albums carry
 * the like mark; the view, genre and order live in the address.
 */
export function MusicLibraryPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const view = pick(params.get('view'), LIBRARY_VIEWS, 'albums')
  const sort = pick(params.get('sort'), LIBRARY_SORTS, 'added')
  const genre = params.get('genre') ?? ''
  const albums = useLibraryAlbums()
  const artists = useLibraryArtists(view === 'artists')
  const songs = useLibraryTracks(view === 'songs')
  const saved = useSavedAlbums()
  const playAlbum = usePlayAlbum()

  const genres = useMemo(
    () => [...new Set((albums.data ?? []).flatMap((album) => album.genres))].sort((a, b) => a.localeCompare(b)),
    [albums.data],
  )
  const genreAlbums = useMemo(() => {
    const keys = new Set(
      (albums.data ?? []).filter((album) => !genre || album.genres.includes(genre)).map((album) => album.mediaKey),
    )
    return keys
  }, [albums.data, genre])
  const albumItems = sortAlbums(
    (albums.data ?? []).filter((album) => genreAlbums.has(album.mediaKey)),
    sort,
  )
  const songItems = (songs.data ?? []).filter((track) => genreAlbums.has(track.albumKey))

  function update(key: string, value: string, fallback: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value && value !== fallback) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  }

  const count =
    view === 'albums'
      ? albums.data && t('musicAlbumCount', { count: albumItems.length })
      : view === 'artists'
        ? artists.data && t('musicArtistCount', { count: artists.data.length })
        : songs.data && t('musicSongCount', { count: songItems.length })
  const empty = albums.data && albums.data.length === 0
  if (empty) return <Navigate to={musicTabPaths.discover} replace />

  return (
    <>
      <MusicHeader tab="library" />
      <FilterBar count={count || null}>
        <Segments
          label={t('musicView')}
          value={view}
          options={[
            { value: 'albums', label: t('musicViewAlbums') },
            { value: 'artists', label: t('musicViewArtists') },
            { value: 'songs', label: t('musicViewSongs') },
          ]}
          onChange={(value) => update('view', value, 'albums')}
        />
        {view === 'artists' ? null : (
          <FilterMenu
            label={t('musicGenreFilter')}
            anyLabel={t('all')}
            value={genres.includes(genre) ? genre : ''}
            options={genres.map((name) => ({ value: name, label: name }))}
            onChange={(value) => update('genre', value, '')}
            className="max-sm:hidden"
          />
        )}
        {view === 'albums' ? (
          <FilterMenu
            label={t('sort')}
            value={sort}
            options={[
              { value: 'added', label: t('filmsSortAdded') },
              { value: 'title', label: t('musicSortTitle') },
              { value: 'artist', label: t('musicSortArtist') },
            ]}
            onChange={(value) => update('sort', value, 'added')}
          />
        ) : null}
      </FilterBar>
      {albums.isPending ? <AlbumGridSkeleton /> : null}
      {albums.error ? <EmptyList>{t('musicLibraryFailed')}</EmptyList> : null}
      {view === 'albums' && albumItems.length > 0 ? (
        <AlbumGrid label={t('musicViewAlbums')}>
          {albumItems.map((album) => (
            <AlbumCard
              key={album.mediaKey}
              to={albumPath(album.mediaKey)}
              title={album.title}
              subtitle={[album.artist, album.releaseYear].filter(Boolean).join(' · ')}
              coverUrl={album.coverUrl}
              liked={saved.has(album.mediaKey)}
              onLike={() => saved.toggle(album.mediaKey)}
              onPlay={() => void playAlbum(album.mediaKey)}
            />
          ))}
        </AlbumGrid>
      ) : null}
      {view === 'artists' ? (
        artists.isPending ? (
          <AlbumGridSkeleton />
        ) : (
          <AlbumGrid label={t('musicViewArtists')}>
            {(artists.data ?? []).map((artist) => (
              <ArtistCard
                key={artist.artistKey ?? artist.name}
                to={artist.artistKey ? artistPath(artist.artistKey) : null}
                name={artist.name || t('unknown')}
                subtitle={t('musicArtistCaption', { albums: artist.albumCount, songs: artist.trackCount })}
                coverUrl={artist.coverUrl}
              />
            ))}
          </AlbumGrid>
        )
      ) : null}
      {view === 'songs' ? (
        songs.isPending ? (
          <TrackListSkeleton />
        ) : (
          <SongList tracks={songItems} label={t('musicViewSongs')} />
        )
      ) : null}
    </>
  )
}

/** Songs of the drive as a track table: a row plays the list from that song. */
export function SongList({ tracks, label }: { tracks: LibraryTrack[]; label: string }) {
  const { t } = useTranslation()
  const player = useMusicPlayer()
  const favorites = useFavoriteSongs()
  return (
    <section aria-label={label} className="px-1 pt-3 pb-14 sm:px-[44px]">
      <TrackTableHead withAlbum />
      {tracks.map((track, index) => {
        const favorite = libraryTrackFavorite(track)
        const current = player.current?.id === track.id
        return (
          <TrackRow
            key={track.id}
            number={index + 1}
            title={track.title}
            to={songPath(track.recordingKey)}
            subtitle={track.artist ?? t('unknown')}
            album={<Link to={albumPath(track.albumKey)}>{track.albumTitle}</Link>}
            quality={formatLabel(track.format)}
            durationMs={track.durationMs}
            current={current}
            playing={current && player.playing}
            onPlay={() => player.play(tracks, index)}
            liked={favorites.has(favorite.mediaKey)}
            likePending={favorites.pendingMediaKey === favorite.mediaKey}
            onLike={() => favorites.toggle(favorite)}
          />
        )
      })}
    </section>
  )
}

export function TrackListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-2 px-4 pt-4 sm:px-[56px]">
      {Array.from({ length: rows }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
        <Skeleton key={index} className="h-11 w-full rounded-[10px] bg-glass" />
      ))}
    </div>
  )
}

// ─── Saved ──────────────────────────────────────────────────────────────────

const SAVED_VIEWS = ['albums', 'songs', 'playlists', 'artists'] as const

/**
 * Music → Saved: the member's liked albums and songs, the playlists synced from their music
 * connectors (Netease), and the artists they follow.
 */
export function MusicSavedPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const view = pick(params.get('view'), SAVED_VIEWS, 'albums')
  const saved = useSavedAlbums()
  const favorites = useFavoriteSongs()
  const library = useLibraryTracks(view === 'songs')
  const playlists = useImportedPlaylists()
  const artists = useSubscriptions('artist', view === 'artists')
  const player = useMusicPlayer()
  const liked = favorites.favorites.data?.tracks ?? []
  const albums = saved.albums.data ?? []
  const lists = playlists.data ?? []

  // A liked song plays when the drive holds it.
  const playable = useMemo(() => {
    const byKey = new Map<string, LibraryTrack>()
    for (const track of library.data ?? []) byKey.set(libraryTrackFavorite(track).mediaKey, track)
    return liked.map((song) => byKey.get(song.mediaKey) ?? null)
  }, [library.data, liked])
  const queue = playable.filter((track): track is LibraryTrack => track !== null)

  const count =
    view === 'albums'
      ? saved.albums.data && t('musicAlbumCount', { count: albums.length })
      : view === 'songs'
        ? favorites.favorites.data !== undefined && t('musicSongCount', { count: liked.length })
        : view === 'playlists'
          ? playlists.data && t('playlistsCount', { count: lists.length })
          : artists.data && t('musicArtistCount', { count: artists.data.length })

  return (
    <>
      <MusicHeader tab="saved" />
      <FilterBar count={count || null}>
        <Segments
          label={t('musicView')}
          value={view}
          options={[
            // The library's own unit first, then what is liked and followed; imported playlists last.
            { value: 'albums', label: t('musicViewAlbums') },
            { value: 'songs', label: t('musicViewLikedSongs') },
            { value: 'artists', label: t('musicViewFollowedArtists') },
            { value: 'playlists', label: t('musicViewPlaylists') },
          ]}
          onChange={(value) =>
            setParams(value === 'albums' ? {} : { view: value }, {
              replace: true,
            })
          }
        />
      </FilterBar>
      {view === 'albums' ? (
        saved.albums.isPending ? (
          <AlbumGridSkeleton />
        ) : albums.length === 0 ? (
          <EmptyList>{t('musicSavedAlbumsEmpty')}</EmptyList>
        ) : (
          <AlbumGrid label={t('musicViewAlbums')}>
            {albums.map((album) => (
              <AlbumCard
                key={album.mediaKey}
                to={albumPath(album.mediaKey)}
                title={album.title}
                subtitle={
                  [
                    'creators' in album ? album.creators.join(', ') : null,
                    album.held === false ? t('searchNotInLibrary') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || null
                }
                coverUrl={'creators' in album ? album.coverUrl : album.posterUrl}
                liked
                onLike={() => saved.toggle(album.mediaKey)}
              />
            ))}
          </AlbumGrid>
        )
      ) : null}
      {view === 'songs' ? (
        favorites.favorites.isPending ? (
          <TrackListSkeleton />
        ) : liked.length === 0 ? (
          <EmptyList>{t('musicLikedSongsEmpty')}</EmptyList>
        ) : (
          <section aria-label={t('musicViewLikedSongs')} className="px-1 pt-3 pb-14 sm:px-[44px]">
            <TrackTableHead withAlbum />
            {liked.map((song, index) => {
              const track = playable[index]
              const current = Boolean(track && player.current?.id === track.id)
              return (
                <TrackRow
                  key={song.mediaKey}
                  number={index + 1}
                  title={song.title}
                  to={songPath(song.mediaKey)}
                  subtitle={song.artists.join(', ') || t('unknown')}
                  album={song.release ? <Link to={albumPath(song.release.externalId)}>{song.release.title}</Link> : ''}
                  quality={track ? formatLabel(track.format) : null}
                  durationMs={song.durationMs}
                  current={current}
                  playing={current && player.playing}
                  onPlay={track ? () => player.play(queue, queue.indexOf(track)) : undefined}
                  liked
                  likePending={favorites.pendingMediaKey === song.mediaKey}
                  onLike={() => favorites.toggle(song)}
                />
              )
            })}
          </section>
        )
      ) : null}
      {view === 'playlists' ? (
        playlists.isPending ? (
          <AlbumGridSkeleton />
        ) : lists.length === 0 ? (
          <EmptyList
            action={
              <Link to="/settings#imports" className="font-semibold text-[14px] text-ink underline">
                {t('musicPlaylistsEmptyAction')}
              </Link>
            }
          >
            {t('musicPlaylistsEmpty')}
          </EmptyList>
        ) : (
          <AlbumGrid label={t('musicViewPlaylists')}>
            {lists.map((list) => (
              <AlbumCard
                key={list.id}
                to={`/library/music/playlists/${encodeURIComponent(list.id)}`}
                title={list.title}
                subtitle={t('musicPlaylistCaption', { count: list.trackCount, source: list.ownerName ?? '' })}
                coverUrl={list.coverUrl}
              />
            ))}
          </AlbumGrid>
        )
      ) : null}
      {view === 'artists' ? (
        <FollowedGrid
          subject="artist"
          query={artists}
          label={t('musicViewFollowedArtists')}
          pathOf={(follow) => artistPath(follow.subjectKey)}
          empty={t('followedEmpty_artist')}
          emptyAction={
            <Link to={musicTabPaths.discover} className="font-semibold text-[14px] text-ink underline">
              {t('musicFollowedEmptyAction')}
            </Link>
          }
        />
      ) : null}
    </>
  )
}

function sortAlbums(albums: LibraryAlbum[], sort: LibrarySort): LibraryAlbum[] {
  if (sort === 'title') return [...albums].sort((a, b) => a.title.localeCompare(b.title))
  if (sort === 'artist') {
    return [...albums].sort(
      (a, b) =>
        (a.artist ?? '').localeCompare(b.artist ?? '') || (a.releaseYear ?? '').localeCompare(b.releaseYear ?? ''),
    )
  }
  return albums
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}
