import {
  buildMusicBrainzMediaKey,
  isMusicBrainzId,
  parseMusicBrainzArtistKey,
  parseMusicBrainzMediaKey,
} from '@shared/media-key'
import { parseMusicSourceRef } from '@shared/music-source'
import type { MusicIdSource, MusicIdType } from '@shared/types/metadata'
import type { MusicSourceItem } from '@shared/types/views'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Navigate, useParams } from 'react-router'
import { albumPath, artistPath, songPath } from '@/components/music/music-format'
import { EmptyList } from '@/components/title/films-chrome'
import { useMusicSourceItem } from '@/hooks/use-music-queries'
import { useMusicAlbumDetails } from '@/hooks/use-resource-queries'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { AlbumSkeleton, MusicAlbumPage, MusicArtistPage } from '@/routes/music-album'
import { MusicSongPage } from '@/routes/music-song'
import { MusicReleaseSearchPage } from '@/routes/release-search'
import { primaryClassName, quietClassName, TopBar } from '@/routes/title-page'

// Albums, songs and artists each have one address by their MusicBrainz id: /music/albums/<release
// group>, /music/songs/<recording>, /music/artists/<artist>. Music MusicBrainz does not know yet
// opens by its service's id instead (/music/songs/spotify-<id>), which goes on to the MusicBrainz
// address once AirMeta has matched it.

type MusicPageKind = 'albums' | 'songs' | 'artists'

const SOURCE_TYPES: Record<MusicPageKind, MusicIdType> = { albums: 'album', songs: 'track', artists: 'artist' }
const SOURCE_NAMES: Record<MusicIdSource, string> = { deezer: 'Deezer', spotify: 'Spotify', applemusic: 'Apple Music' }

/** `/music/albums/:id`: an album by its release group, or by a music service's id. */
export function MusicAlbumAddress() {
  const { id = '' } = useParams()
  if (isMusicBrainzId(id)) return <MusicAlbumPage key={id} mediaKey={buildMusicBrainzMediaKey('release-group', id)} />
  return <MusicSourceAddress kind="albums" value={id} />
}

/** `/music/albums/:id/releases`: the release search for an album. */
export function MusicAlbumReleasesAddress() {
  const { id = '' } = useParams()
  if (!isMusicBrainzId(id)) return <MusicNotFound />
  return <MusicReleaseSearchPage key={id} mediaKey={buildMusicBrainzMediaKey('release-group', id)} />
}

/** `/music/songs/:id`: a song by its recording, or by a music service's id. */
export function MusicSongAddress() {
  const { id = '' } = useParams()
  if (isMusicBrainzId(id)) return <MusicSongPage key={id} mediaKey={buildMusicBrainzMediaKey('recording', id)} />
  return <MusicSourceAddress kind="songs" value={id} />
}

/** `/music/artists/:id`: an artist by their MusicBrainz id, or by a music service's id. */
export function MusicArtistAddress() {
  const { id = '' } = useParams()
  if (isMusicBrainzId(id)) return <MusicArtistPage key={id} artistKey={`musicbrainz:artist:${id}`} />
  // The older form, `/music/artists/musicbrainz:artist:<mbid>`.
  if (parseMusicBrainzArtistKey(id)) return <Navigate to={artistPath(id)} replace />
  return <MusicSourceAddress kind="artists" value={id} />
}

/** `/music/editions/:id`: an album's edition opens the album it belongs to. */
export function MusicEditionAddress() {
  const { id = '' } = useParams()
  if (!isMusicBrainzId(id)) return <MusicNotFound />
  return <EditionRedirect mediaKey={buildMusicBrainzMediaKey('release', id)} />
}

/** `/music/:key`: the older album address by its MusicBrainz key, which opens the album at its address. */
export function LegacyMusicAlbumAddress() {
  const { key = '' } = useParams()
  const parts = parseMusicBrainzMediaKey(key)
  if (parts?.resourceType === 'release-group') return <Navigate to={albumPath(key)} replace />
  if (parts?.resourceType === 'release') return <EditionRedirect mediaKey={key} />
  return <MusicNotFound />
}

/** `/music/:key/releases`: the older release search address. */
export function LegacyMusicReleasesAddress() {
  const { key = '' } = useParams()
  if (parseMusicBrainzMediaKey(key)?.resourceType !== 'release-group') return <MusicNotFound />
  return <Navigate to={`${albumPath(key)}/releases`} replace />
}

/** Goes from an album's edition to its album, once MusicBrainz says which album that is. */
function EditionRedirect({ mediaKey }: { mediaKey: string }) {
  const details = useMusicAlbumDetails(mediaKey)
  const album = details.data?.mediaKey === mediaKey ? details.data : null
  if (album) return <Navigate to={albumPath(album.releaseGroupMbid)} replace />
  if (details.isPending || details.isFetching) return <AlbumSkeleton />
  return <MusicNotFound message={details.error instanceof Error ? details.error.message : undefined} />
}

function MusicSourceAddress({ kind, value }: { kind: MusicPageKind; value: string }) {
  const ref = parseMusicSourceRef(value)
  if (!ref) return <MusicNotFound />
  return <MusicSourcePage key={value} kind={kind} source={ref.source} id={ref.id} />
}

/** Where a matched item's MusicBrainz page is; null while MusicBrainz does not know it. */
function matchedPath(kind: MusicPageKind, item: MusicSourceItem): string | null {
  const ids = item.musicbrainz
  if (kind === 'songs') return songPath(ids?.recording)
  if (kind === 'albums') return ids?.releaseGroup ? albumPath(ids.releaseGroup) : null
  return ids?.artist ? artistPath(ids.artist) : null
}

/**
 * A Deezer, Spotify or Apple Music item by its id there. Matched, it opens its MusicBrainz page;
 * otherwise it shows what the service calls it, that MusicBrainz does not know it yet, and a link
 * to it on the service.
 */
function MusicSourcePage({ kind, source, id }: { kind: MusicPageKind; source: MusicIdSource; id: string }) {
  const { t } = useTranslation()
  const item = useMusicSourceItem(source, SOURCE_TYPES[kind], id)
  const target = item.data ? matchedPath(kind, item.data) : null
  if (target) return <Navigate to={target} replace />
  if (item.isPending) return <AlbumSkeleton />
  if (item.error instanceof ApiError && item.error.status === 404) return <MusicNotFound />
  if (!item.data) {
    return (
      <>
        <TopBar />
        <div className="pt-16">
          <EmptyList
            action={
              <button
                type="button"
                onClick={() => void item.refetch()}
                disabled={item.isFetching}
                className={cn(primaryClassName, quietClassName, 'disabled:opacity-70')}
              >
                <RefreshCw className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                {t('musicSourceRetry')}
              </button>
            }
          >
            {t('musicSourceUnavailable')}
          </EmptyList>
        </div>
      </>
    )
  }
  const label = kind === 'albums' ? t('musicTypeAlbum') : kind === 'songs' ? t('musicSong') : t('musicArtist')
  const name = SOURCE_NAMES[source]
  return (
    <div className="relative">
      <TopBar />
      <section className="px-4 pt-20 pb-14 sm:px-[56px] sm:pt-[100px]">
        <small className="font-semibold text-[13px] text-ink-2">{`${label} · ${name}`}</small>
        <h1 className="mt-2 font-bold text-[34px] text-ink leading-none tracking-[-0.02em] sm:text-[56px]">
          {item.data.title ?? name}
        </h1>
        {kind !== 'artists' && item.data.artist ? (
          <div className="mt-3 font-semibold text-[17px] text-ink">{item.data.artist}</div>
        ) : null}
        <p className="mt-4 max-w-[560px] text-[15px] text-ink-2 leading-[1.55]">{t('musicSourceUnknown')}</p>
        <a
          href={item.data.sourceUrl}
          target="_blank"
          rel="noreferrer"
          className={cn(primaryClassName, quietClassName, 'mt-6 hover:bg-glass')}
        >
          <ExternalLink className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
          {t('musicSourceOpen', { source: name })}
        </a>
      </section>
    </div>
  )
}

function MusicNotFound({ message }: { message?: string }) {
  const { t } = useTranslation()
  return (
    <>
      <TopBar />
      <div className="pt-16">
        <EmptyList>{message ?? t('mediaNotFound')}</EmptyList>
      </div>
    </>
  )
}
