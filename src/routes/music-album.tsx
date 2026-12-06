import { artistReleaseKind, isStudioAlbumOrEp } from '@shared/music-releases'
import type { LibraryTrack } from '@shared/types/library'
import type { MusicAlbumDetails, MusicArtistDetails, MusicArtistLink } from '@shared/types/metadata'
import type { RequestSummary } from '@shared/types/requests'
import type { MusicPageState } from '@shared/types/views'
import { Clock3, Download, Ellipsis, ExternalLink, Heart, Play, Search, Shuffle, UserRound } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { FollowControl } from '@/components/follows/follow-control'
import { AlbumReleaseDialog } from '@/components/music/album-release-dialog'
import { ArtistDiscography, type DiscographyEntry } from '@/components/music/artist-discography'
import { ArtistRequestDialog } from '@/components/music/artist-request-dialog'
import { ArtistTopSongs } from '@/components/music/artist-top-songs'
import { AlbumCard, AlbumCover, ArtistCard, TrackRow, TrackTableHead } from '@/components/music/music-chrome'
import {
  albumPath,
  albumQualityLabel,
  artistPath,
  formatLabel,
  songPath,
  totalMinutes,
} from '@/components/music/music-format'
import { RequestRefusal, useRequestComposer } from '@/components/requests/request-composer'
import { ScrollRow } from '@/components/scroll-row'
import { TextExcerpt } from '@/components/text-excerpt'
import { EmptyList } from '@/components/title/films-chrome'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/contexts/auth'
import { useMusicPlayer } from '@/contexts/music-player'
import {
  albumKeyOf,
  favoriteTrackInput,
  useFavoriteSongs,
  useMusicArtist,
  useMusicPageState,
  useSavedAlbums,
} from '@/hooks/use-music-queries'
import { isRequestDownloadActive, requestProgress } from '@/hooks/use-request-queries'
import { type AlbumTracksState, useMusicAlbumPage } from '@/hooks/use-resource-queries'
import { useMarkFollowSeen } from '@/hooks/use-subscription-queries'
import { cn } from '@/lib/utils'
import { ActionSibling, brandClassName, primaryClassName, quietClassName, TopBar } from '@/routes/title-page'
import { usePlayAlbum } from './music'

/**
 * An album (album.html): a cover-tinted header with play, shuffle and like, and the track list
 * with the playing track marked and a like per track. An album the drive does not hold offers
 * Get it, which asks for it like a film; it plays once its download is filed in the library.
 */
export function MusicAlbumPage({ mediaKey: key }: { mediaKey: string }) {
  const { t } = useTranslation()
  const details = useMusicAlbumPage(key)
  const album = details.album
  const albumKey = album ? albumKeyOf(album) : null
  const artistId = album?.artists.find((artist) => artist.id)?.id ?? null
  const artistKey = artistId ? `musicbrainz:artist:${artistId}` : null
  const state = useMusicPageState(albumKey, key, artistKey ?? undefined).data ?? null
  const request = state?.request ?? null
  const held = state?.heldAlbum ?? null

  if (details.isPending) return <AlbumSkeleton />
  if (!album || !albumKey) {
    return (
      <>
        <TopBar />
        <div className="pt-16">
          <EmptyList>{details.error instanceof Error ? details.error.message : t('mediaNotFound')}</EmptyList>
        </div>
      </>
    )
  }
  const tracks = state?.tracks ?? []
  const listed = album.media.flatMap((medium) =>
    medium.tracks.map((track) => ({ disc: medium.position, track, discs: album.media.length })),
  )
  const minutes = totalMinutes(
    held?.durationMs || listed.reduce((total, item) => total + (item.track.lengthMs ?? 0), 0),
  )
  const counted = details.tracks === 'ready' || tracks.length > 0
  const meta = [
    album.releaseYear,
    counted ? t('musicTrackCount', { count: listed.length || tracks.length }) : null,
    minutes ? t('musicMinutes', { count: minutes }) : null,
    albumQualityLabel(held?.formats ?? [], tracks),
  ]
    .filter(Boolean)
    .join(' · ')
  const coverUrl = album.coverArt.frontUrl ?? album.coverArt.frontThumbnailUrl

  return (
    <div className="relative">
      <TopBar />
      <div className="relative isolate grid grid-cols-1 items-end gap-6 px-4 pt-20 pb-6 sm:grid-cols-[220px_1fr] sm:gap-10 sm:px-[56px] sm:pt-[100px] sm:pb-9 lg:grid-cols-[280px_1fr]">
        {coverUrl ? (
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-center bg-cover opacity-35 blur-[60px] saturate-[1.3] [mask-image:linear-gradient(black_30%,transparent)]"
            style={{ backgroundImage: `url(${album.coverArt.frontThumbnailUrl ?? coverUrl})` }}
          />
        ) : null}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[linear-gradient(0deg,var(--ground),color-mix(in_srgb,var(--ground)_20%,transparent))]"
        />
        <AlbumCover
          url={coverUrl}
          className="mx-auto size-[220px] rounded-xl shadow-[0_24px_60px_color-mix(in_srgb,var(--shadow)_55%,transparent)] sm:mx-0 lg:size-[280px]"
        />
        <div className="min-w-0">
          <small className="font-semibold text-[13px] text-ink-2">{albumTypeLabel(album, t)}</small>
          <h1 className="mt-2 font-bold text-[34px] text-ink leading-none tracking-[-0.02em] sm:text-[56px]">
            {album.title}
          </h1>
          <div className="mt-3 font-semibold text-[17px] text-ink">
            {artistKey ? (
              <Link to={artistPath(artistKey)} className="hover:underline">
                {album.artist}
              </Link>
            ) : (
              (album.artist ?? t('unknown'))
            )}
          </div>
          <div className="mt-1.5 text-[14px] text-ink-2 tabular-nums">{meta}</div>
          <AlbumActions
            album={album}
            albumKey={albumKey}
            tracks={tracks}
            request={request}
            artistKey={artistKey}
            state={state}
          />
        </div>
      </div>
      <AlbumTracks
        state={details.tracks}
        onRetry={details.retryTracks}
        album={album}
        listed={listed}
        tracks={tracks}
        favoriteKeys={state?.favoriteKeys ?? []}
      />
      {artistKey ? (
        <MoreByArtist
          artistKey={artistKey}
          artist={album.artist ?? ''}
          albums={album.relatedAlbums ?? []}
          heldAlbums={state?.artistAlbums ?? []}
        />
      ) : null}
    </div>
  )
}

function AlbumActions({
  album,
  albumKey,
  tracks,
  request,
  artistKey,
  state,
}: {
  album: MusicAlbumDetails
  albumKey: string
  tracks: LibraryTrack[]
  request: RequestSummary | null
  artistKey: string | null
  state: MusicPageState | null
}) {
  const { t } = useTranslation()
  const player = useMusicPlayer()
  const saved = useSavedAlbums(state)
  const { requestItem, pending, refusalFor } = useRequestComposer()
  const liked = saved.has(album.mediaKey) || saved.has(albumKey)
  const likeKey = saved.has(albumKey) ? albumKey : album.mediaKey
  const navigate = useNavigate()
  const { isAdmin } = useAuth()

  let primary: ReactNode
  if (tracks.length > 0) {
    primary = (
      <button type="button" onClick={() => player.play(tracks)} className={cn(primaryClassName, brandClassName)}>
        <Play className="size-5 shrink-0 fill-current" aria-hidden="true" />
        {t('musicPlay')}
      </button>
    )
  } else if (request) {
    primary = <RequestState request={request} />
  } else {
    primary = (
      <button
        type="button"
        disabled={pending}
        onClick={() => requestItem({ mediaKey: album.mediaKey, kind: 'music', title: album.title }, { inline: true })}
        className={cn(primaryClassName, brandClassName, 'disabled:opacity-70')}
      >
        <Download className="size-5 shrink-0" strokeWidth={2} aria-hidden="true" />
        {t('titleGet')}
      </button>
    )
  }

  return (
    <>
      <div className="mt-6 flex items-start gap-3">
        {primary}
        {tracks.length > 0 ? (
          <button
            type="button"
            onClick={() => player.play(tracks, 0, { shuffle: true })}
            className={cn(primaryClassName, quietClassName, 'hover:bg-glass max-sm:hidden')}
          >
            <Shuffle className="size-5 shrink-0" aria-hidden="true" />
            {t('musicShuffle')}
          </button>
        ) : null}
        <ActionSibling
          label={liked ? t('musicUnlikeAlbum') : t('musicLikeAlbum')}
          pressed={liked}
          aria-pressed={liked}
          disabled={saved.pendingKey !== null}
          onClick={() => saved.toggle(likeKey)}
        >
          <Heart className={cn('size-[22px]', liked && 'fill-current')} strokeWidth={1.8} aria-hidden="true" />
        </ActionSibling>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <ActionSibling label={t('more')}>
                <Ellipsis className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
              </ActionSibling>
            }
          />
          <DropdownMenuContent align="end" sideOffset={8} className="w-60 rounded-xl p-1.5">
            {tracks.length > 0 ? (
              <DropdownMenuItem
                className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px] sm:hidden"
                onClick={() => player.play(tracks, 0, { shuffle: true })}
              >
                <Shuffle strokeWidth={1.8} />
                {t('musicShuffle')}
              </DropdownMenuItem>
            ) : null}
            {artistKey ? (
              <DropdownMenuItem
                className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px]"
                onClick={() => navigate(artistPath(artistKey))}
              >
                <UserRound strokeWidth={1.8} />
                {t('musicGoToArtist')}
              </DropdownMenuItem>
            ) : null}
            {isAdmin ? (
              <DropdownMenuItem
                className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px]"
                onClick={() => navigate(`${albumPath(albumKey)}/releases`)}
              >
                <Search strokeWidth={1.8} />
                {t('musicSearchReleases')}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px]"
              onClick={() =>
                window.open(
                  `https://musicbrainz.org/release-group/${album.releaseGroupMbid}`,
                  '_blank',
                  'noopener,noreferrer',
                )
              }
            >
              <ExternalLink strokeWidth={1.8} />
              {t('musicOpenMusicBrainz')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <RequestRefusal message={refusalFor({ mediaKey: album.mediaKey })} className="mt-3" />
    </>
  )
}

/** Where the member's request for an album or song stands, as a quiet primary action. */
export function RequestState({ request, arrivingHint }: { request: RequestSummary; arrivingHint?: string }) {
  const { t } = useTranslation()
  if (request.stage === 'downloading' || isRequestDownloadActive(request)) {
    const progress = requestProgress(request)
    return (
      <span title={arrivingHint ?? t('musicArrivingHint')} className={cn(primaryClassName, quietClassName)}>
        <Download className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <span className="truncate tabular-nums">
          {progress === null ? t('titleArriving') : `${t('titleArriving')} · ${progress}%`}
        </span>
      </span>
    )
  }
  if (request.stage === 'pending') {
    return (
      <span title={t('titleAwaitingApprovalHint')} className={cn(primaryClassName, quietClassName)}>
        <Clock3 className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        {t('titleAwaitingApproval')}
      </span>
    )
  }
  return (
    <span title={t('titleAwaitingReleaseHint')} className={cn(primaryClassName, quietClassName)}>
      <Clock3 className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
      {request.stage === 'completed' ? t('musicFiling') : t('titleAwaitingRelease')}
    </span>
  )
}

/**
 * The track list once the album's edition is read: rows while it is, and when it cannot be, a
 * notice with a retry above whatever the drive holds of the album.
 */
function AlbumTracks({
  state,
  onRetry,
  ...list
}: { state: AlbumTracksState; onRetry: () => void } & Parameters<typeof TrackList>[0]) {
  const { t } = useTranslation()
  if (state === 'loading' && list.tracks.length === 0) {
    return (
      <section aria-label={t('trackList')} aria-busy="true" className="space-y-2 px-4 pb-10 sm:px-[56px]">
        {Array.from({ length: 6 }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholder rows have no identity
          <Skeleton key={index} className="h-10 w-full rounded-lg bg-glass" />
        ))}
      </section>
    )
  }
  if (state === 'failed') {
    return (
      <>
        <div role="alert" className="flex items-center gap-3 px-4 pb-4 text-[14px] text-ink-2 sm:px-[56px]">
          {t('musicTracksUnavailable')}
          <button
            type="button"
            onClick={onRetry}
            className="rounded-full border border-line px-3 py-1 font-semibold text-[13px] text-ink hover:bg-glass"
          >
            {t('tryAgain')}
          </button>
        </div>
        {list.tracks.length > 0 ? <TrackList {...list} /> : null}
      </>
    )
  }
  return <TrackList {...list} />
}

/**
 * The album's tracks from MusicBrainz, each matched to the drive's file when it holds one: a held
 * track plays the album from there; files that match no listed track follow at the end.
 */
function TrackList({
  album,
  listed,
  tracks,
  favoriteKeys,
}: {
  album: MusicAlbumDetails
  listed: Array<{ disc: number; track: MusicAlbumDetails['media'][number]['tracks'][number]; discs: number }>
  tracks: LibraryTrack[]
  favoriteKeys: string[]
}) {
  const { t } = useTranslation()
  const player = useMusicPlayer()
  const favorites = useFavoriteSongs(favoriteKeys)
  const byPlace = new Map(tracks.map((track) => [`${track.discNumber}:${track.trackNumber}`, track]))
  const placed = new Set<string>()
  const rows = listed.map(({ disc, track }) => {
    const file = byPlace.get(`${disc}:${track.position}`) ?? null
    if (file) placed.add(file.id)
    return {
      key: `${disc}:${track.position}`,
      number: track.position,
      title: track.title,
      recordingKey: track.recordingMediaKey,
      durationMs: track.lengthMs ?? file?.durationMs ?? null,
      file,
      favorite: favoriteTrackInput(album, {
        discNumber: disc,
        trackNumber: track.position,
        title: track.title,
        recordingKey: track.recordingMediaKey,
        durationMs: track.lengthMs,
        isrcs: track.isrcs,
      }),
    }
  })
  for (const file of tracks) {
    if (placed.has(file.id)) continue
    rows.push({
      key: file.id,
      number: file.trackNumber ?? 0,
      title: file.title,
      recordingKey: null,
      durationMs: file.durationMs,
      file,
      favorite: favoriteTrackInput(album, {
        discNumber: file.discNumber,
        trackNumber: file.trackNumber ?? 0,
        title: file.title,
        recordingKey: file.recordingKey,
        durationMs: file.durationMs,
      }),
    })
  }
  // The queue is the album's held tracks in the listed order.
  const queue = rows.flatMap((row) => (row.file ? [row.file] : []))
  if (rows.length === 0) return <EmptyList>{t('musicNoTracks')}</EmptyList>

  return (
    <section aria-label={t('trackList')} className="px-1 pb-10 sm:px-[44px]">
      <TrackTableHead />
      {rows.map((row) => {
        const current = Boolean(row.file && player.current?.id === row.file.id)
        const file = row.file
        return (
          <TrackRow
            key={row.key}
            number={row.number || null}
            title={row.title}
            to={songPath(row.recordingKey ?? row.file?.recordingKey)}
            quality={
              file ? (
                formatLabel(file.format)
              ) : row.recordingKey ? (
                <GetSongButton mediaKey={row.recordingKey} title={row.title} />
              ) : null
            }
            durationMs={row.durationMs}
            current={current}
            playing={current && player.playing}
            onPlay={file ? () => player.play(queue, queue.indexOf(file)) : undefined}
            liked={favorites.has(row.favorite.mediaKey)}
            likePending={favorites.pendingMediaKey === row.favorite.mediaKey}
            onLike={() => favorites.toggle(row.favorite)}
          />
        )
      })}
    </section>
  )
}

/** A small Get it for one song the drive does not hold: asks for its MusicBrainz recording. */
function GetSongButton({ mediaKey, title }: { mediaKey: string; title: string }) {
  const { t } = useTranslation()
  const { requestItem, pending } = useRequestComposer()
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={t('musicGetSong', { title })}
      onClick={() => requestItem({ mediaKey, kind: 'music', title })}
      className="rounded-full border border-line px-2.5 py-0.5 font-semibold text-[12px] text-ink-2 hover:bg-glass hover:text-ink disabled:opacity-70"
    >
      {t('titleGet')}
    </button>
  )
}

/** "<Artist> 的其他专辑": the artist's other albums, the drive's own first. */
function MoreByArtist({
  artistKey,
  artist,
  albums,
  heldAlbums,
}: {
  artistKey: string
  artist: string
  albums: NonNullable<MusicAlbumDetails['relatedAlbums']>
  heldAlbums: MusicPageState['artistAlbums']
}) {
  const { t } = useTranslation()
  const held = new Set(heldAlbums.map((album) => album.mediaKey))
  const others = [...albums].sort((a, b) => Number(held.has(b.mediaKey)) - Number(held.has(a.mediaKey))).slice(0, 12)
  if (others.length === 0) return null
  return (
    <section aria-label={t('musicMoreBy', { artist })} className="pb-14">
      <div className="flex items-baseline justify-between px-4 pb-4 sm:px-[56px]">
        <h2 className="font-bold text-[20px] text-ink">{t('musicMoreBy', { artist })}</h2>
        <Link to={artistPath(artistKey)} className="font-semibold text-[14px] text-ink-2 hover:text-ink">
          {t('musicAllAlbums')}
        </Link>
      </div>
      <div className="px-4 sm:px-[56px]">
        <ScrollRow className="gap-[18px] pb-2">
          {others.map((album) => (
            <AlbumCard
              key={album.mediaKey}
              to={albumPath(album.mediaKey)}
              title={album.title}
              subtitle={[album.releaseYear, held.has(album.mediaKey) ? t('musicInLibrary') : null]
                .filter(Boolean)
                .join(' · ')}
              coverUrl={album.coverArt.frontThumbnailUrl}
              fallbackCoverUrl={album.fallbackImageUrl}
              className="w-[150px] flex-none snap-start sm:w-[180px]"
            />
          ))}
        </ScrollRow>
      </div>
    </section>
  )
}

/**
 * An artist (in album.html's system): who they are, with their band's members or the bands they
 * play in, their most listened songs, their essential albums, then their whole discography by
 * kind, each release held in the drive or there to get.
 */
export function MusicArtistPage({ artistKey: key }: { artistKey: string }) {
  const { t, i18n } = useTranslation()
  const details = useMusicArtist(key)
  const artist = details.data ?? null
  const state = useMusicPageState(artist?.mediaKey ?? null, key).data ?? null
  useMarkFollowSeen(state?.follow)
  const saved = useSavedAlbums(state)
  const playAlbum = usePlayAlbum()
  const mine = state?.artistAlbums ?? []
  const entries = discographyEntries(artist?.albums ?? [], mine, state?.albumRequests ?? [], t)
  // A request for the artist's albums offers their own studio albums and EPs, as following them counts.
  const albumEntries = entries.filter((entry) => entry.studio)
  const { requestItem } = useRequestComposer()
  const [requesting, setRequesting] = useState(false)
  const [choosing, setChoosing] = useState<DiscographyEntry | null>(null)
  const { isAdmin } = useAuth()
  const missing = albumEntries.filter((entry) => !entry.held && !entry.request).length

  if (details.isPending) return <AlbumSkeleton />
  if (!artist) {
    return (
      <>
        <TopBar />
        <div className="pt-16">
          <EmptyList>{details.error instanceof Error ? details.error.message : t('mediaNotFound')}</EmptyList>
        </div>
      </>
    )
  }
  const portrait = artist.photoUrl ?? mine[0]?.coverUrl ?? artist.albums[0]?.coverArt.frontThumbnailUrl ?? null
  const facts = [
    artist.type ? t(`musicArtistType.${artist.type}`, { defaultValue: artist.type }) : null,
    artist.country,
    artist.beginYear ? `${artist.beginYear}–${artist.endYear ?? ''}` : null,
    artist.genres.slice(0, 3).join(' / ') || null,
    artist.listens?.listenerCount
      ? t('musicArtistListeners', {
          count: artist.listens.listenerCount,
          formatted: new Intl.NumberFormat(i18n.language).format(artist.listens.listenerCount),
        })
      : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="relative">
      <TopBar />
      <div
        className={cn(
          'relative isolate grid grid-cols-1 items-end gap-6 px-4 pt-20 pb-8 sm:grid-cols-[220px_1fr] sm:gap-10 sm:px-[56px] sm:pt-[100px] sm:pb-10',
          artist.backgroundUrl && 'pt-[200px] sm:pt-[min(34vh,320px)]',
        )}
      >
        <ArtistBackdrop backgroundUrl={artist.backgroundUrl} photoUrl={artist.photoUrl} />
        <div className="mx-auto w-[180px] sm:mx-0 sm:w-[220px]">
          <ArtistCard to={null} name="" subtitle="" coverUrl={portrait} />
        </div>
        <div className="min-w-0">
          <small className="font-semibold text-[13px] text-ink-2">{t('musicArtist')}</small>
          <h1 className="mt-2 font-bold text-[34px] text-ink leading-none tracking-[-0.02em] sm:text-[56px]">
            {artist.name}
          </h1>
          {artist.disambiguation ? <div className="mt-3 text-[15px] text-ink-2">{artist.disambiguation}</div> : null}
          <div className="mt-1.5 text-[14px] text-ink-2 tabular-nums">{facts}</div>
          <ArtistLinks label={t('musicMembers')} artists={artist.members ?? []} />
          <ArtistLinks label={t('musicMemberOf')} artists={artist.groups ?? []} />
          {artist.biography ? (
            <TextExcerpt
              text={artist.biography.summary}
              title={artist.name}
              label={t('textExcerptLabel')}
              source={{ label: t('musicArtistBioWikipedia'), url: artist.biography.url }}
              className="mt-4"
              textClassName="text-[14px] leading-[1.55]"
            />
          ) : null}
          <div className="mt-6 flex flex-wrap gap-3">
            {mine.length > 0 ? (
              <button
                type="button"
                onClick={() => void playAlbum(mine[0].mediaKey)}
                className={cn(primaryClassName, brandClassName)}
              >
                <Play className="size-5 shrink-0 fill-current" aria-hidden="true" />
                {t('musicPlay')}
              </button>
            ) : null}
            {missing > 0 ? (
              <button
                type="button"
                onClick={() => setRequesting(true)}
                className={cn(primaryClassName, mine.length > 0 ? quietClassName : brandClassName)}
              >
                <Download className="size-5 shrink-0" strokeWidth={2} aria-hidden="true" />
                {t('titleGet')}
              </button>
            ) : null}
            <FollowControl
              subject="artist"
              subjectKey={key}
              name={artist.name}
              follow={state ? state.follow : undefined}
              look="pill"
            />
          </div>
        </div>
      </div>
      <ArtistTopSongs songs={artist.topTracks ?? []} held={state?.tracks ?? []} />
      <EssentialAlbums albums={artist.essentialAlbums ?? []} held={mine} />
      <ArtistDiscography
        entries={entries}
        liked={(mediaKey) => saved.has(mediaKey)}
        onLike={(mediaKey) => saved.toggle(mediaKey)}
        onPlay={(mediaKey) => void playAlbum(mediaKey)}
        onRequest={(entry) => requestItem({ mediaKey: entry.mediaKey, kind: 'music', title: entry.title })}
        tracks={state?.tracks ?? []}
        onChooseRelease={isAdmin ? setChoosing : undefined}
      />
      {artist.similarArtists?.length ? (
        <ArtistRow title={t('musicSimilarArtists')}>
          {artist.similarArtists.map((similar) => (
            <ArtistCard
              key={similar.deezerId}
              to={similar.mbid ? artistPath(`musicbrainz:artist:${similar.mbid}`) : null}
              name={similar.name}
              subtitle=""
              coverUrl={similar.thumbnailUrl ?? similar.imageUrl}
              className="w-[120px] flex-none snap-start sm:w-[150px]"
            />
          ))}
        </ArtistRow>
      ) : null}
      {choosing ? (
        <AlbumReleaseDialog
          albumKey={choosing.mediaKey}
          requestId={choosing.request?.status === 'approved' ? choosing.request.id : undefined}
          onClose={() => setChoosing(null)}
        />
      ) : null}
      <ArtistRequestDialog
        open={requesting}
        artist={{ mediaKey: key, name: artist.name, photoUrl: portrait }}
        following={state?.follow?.mode ?? null}
        entries={albumEntries}
        onClose={() => setRequesting(false)}
      />
    </div>
  )
}

/**
 * The artist's releases with where the library stands on each, newest first: what MusicBrainz
 * lists, and the albums the library holds that it does not.
 */
function discographyEntries(
  albums: MusicArtistDetails['albums'],
  held: MusicPageState['artistAlbums'],
  requests: MusicPageState['albumRequests'],
  t: (key: string) => string,
): DiscographyEntry[] {
  const holding = new Map(held.map((album) => [album.mediaKey, album]))
  const requested = new Map(requests.map((request) => [request.mediaKey, request]))
  const listed = new Set(albums.map((album) => album.mediaKey))
  const entries: DiscographyEntry[] = [
    ...albums.map((album) => ({
      mediaKey: album.mediaKey,
      title: album.title,
      year: album.releaseYear,
      kind: artistReleaseKind(album),
      label: releaseLabel(album, t),
      studio: isStudioAlbumOrEp(album),
      coverUrl: holding.get(album.mediaKey)?.coverUrl ?? album.coverArt.frontThumbnailUrl,
      fallbackCoverUrl: album.fallbackImageUrl ?? null,
      held: holding.has(album.mediaKey),
      heldTracks: holding.get(album.mediaKey)?.trackCount ?? 0,
      listedTracks: holding.get(album.mediaKey)?.listedTrackCount ?? 0,
      request: requested.get(album.mediaKey) ?? null,
    })),
    ...held
      .filter((album) => !listed.has(album.mediaKey))
      .map((album) => ({
        mediaKey: album.mediaKey,
        title: album.title,
        year: album.releaseYear,
        kind: 'album' as const,
        label: null,
        studio: true,
        coverUrl: album.coverUrl,
        fallbackCoverUrl: null,
        held: true,
        heldTracks: album.trackCount,
        listedTracks: album.listedTrackCount,
        request: null,
      })),
  ]
  return entries.sort((a, b) => (b.year ?? '').localeCompare(a.year ?? ''))
}

/** What a release's section leaves unsaid: EP or Single among singles and EPs, the lead artist of an appearance. */
function releaseLabel(album: MusicArtistDetails['albums'][number], t: (key: string) => string): string | null {
  const kind = artistReleaseKind(album)
  if (kind === 'appears-on') return album.artist
  if (kind !== 'single-ep') return null
  return album.primaryType?.toLowerCase() === 'ep' ? 'EP' : t('musicTypeSingle')
}

/** A band's members, or the bands a musician plays in, each opening their artist page. */
function ArtistLinks({ label, artists }: { label: string; artists: MusicArtistLink[] }) {
  if (artists.length === 0) return null
  return (
    <p className="mt-2 text-[14px] text-ink-2">
      <span className="text-ink-3">{label} </span>
      {artists.map((artist, index) => (
        <span key={artist.mbid}>
          {index > 0 ? ', ' : null}
          <Link to={artistPath(artist.mediaKey)} className="font-semibold text-ink hover:underline">
            {artist.name}
          </Link>
        </span>
      ))}
    </p>
  )
}

/** The artist's most listened studio albums, in a row that scrolls sideways. */
function EssentialAlbums({
  albums,
  held,
}: {
  albums: NonNullable<MusicArtistDetails['essentialAlbums']>
  held: MusicPageState['artistAlbums']
}) {
  const { t } = useTranslation()
  if (albums.length === 0) return null
  const holding = new Set(held.map((album) => album.mediaKey))
  return (
    <section aria-label={t('musicEssentialAlbums')} className="pb-10">
      <h2 className="px-4 pt-2 pb-4 font-bold text-[20px] text-ink sm:px-[56px]">{t('musicEssentialAlbums')}</h2>
      <div className="px-4 sm:px-[56px]">
        <ScrollRow className="gap-[18px] pb-2">
          {albums.map((album) => (
            <AlbumCard
              key={album.mediaKey}
              to={albumPath(album.mediaKey)}
              title={album.title}
              subtitle={[album.releaseYear, holding.has(album.mediaKey) ? t('musicInLibrary') : null]
                .filter(Boolean)
                .join(' · ')}
              coverUrl={album.coverArt.frontThumbnailUrl}
              fallbackCoverUrl={album.fallbackImageUrl}
              className="w-[150px] flex-none snap-start sm:w-[180px]"
            />
          ))}
        </ScrollRow>
      </div>
    </section>
  )
}

/**
 * Behind an artist's header: their wide fanart.tv photo fading into the page, or else their photo
 * blurred into a wash of its colours, under the ground-coloured fade text sits on.
 */
function ArtistBackdrop({ backgroundUrl, photoUrl }: { backgroundUrl: string | null; photoUrl: string | null }) {
  return (
    <>
      {backgroundUrl ? (
        <img
          src={backgroundUrl}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 -z-10 size-full object-cover object-[center_22%] opacity-80 [mask-image:linear-gradient(black_45%,transparent)]"
          onError={(event) => {
            event.currentTarget.style.display = 'none'
          }}
        />
      ) : photoUrl ? (
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-center bg-cover opacity-45 blur-[60px] saturate-[1.4] [mask-image:linear-gradient(black_30%,transparent)]"
          style={{ backgroundImage: `url(${photoUrl})` }}
        />
      ) : null}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[linear-gradient(0deg,var(--ground),color-mix(in_srgb,var(--ground)_20%,transparent)_70%,transparent)]"
      />
    </>
  )
}

/** Artists in one row that scrolls sideways, as the similar artists beneath the albums. */
function ArtistRow({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="pb-12">
      <h2 className="px-4 pt-2 pb-4 font-bold text-[20px] text-ink sm:px-[56px]">{title}</h2>
      <div className="px-4 sm:px-[56px]">
        <ScrollRow className="gap-[18px] pb-2">{children}</ScrollRow>
      </div>
    </section>
  )
}

export function AlbumSkeleton() {
  return (
    <div className="px-4 pt-20 sm:px-[56px] sm:pt-[100px]">
      <div className="flex items-end gap-10">
        <Skeleton className="size-[220px] rounded-xl bg-glass lg:size-[280px]" />
        <div className="flex-1 space-y-3 max-sm:hidden">
          <Skeleton className="h-4 w-16 bg-glass" />
          <Skeleton className="h-12 w-2/3 bg-glass" />
          <Skeleton className="h-5 w-40 bg-glass" />
        </div>
      </div>
    </div>
  )
}

function albumTypeLabel(album: MusicAlbumDetails, t: (key: string) => string): string {
  const type = album.primaryType?.toLowerCase()
  if (type === 'ep') return 'EP'
  if (type === 'single') return t('musicTypeSingle')
  return t('musicTypeAlbum')
}
