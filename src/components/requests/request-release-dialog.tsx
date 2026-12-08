import { getMediaKeyLibraryKind, musicRequestTarget, parseTmdbMediaKey } from '@shared/media-key'
import { seasonSearchToken } from '@shared/release-season'
import type { MediaKind } from '@shared/types/common'
import type { BookFormat } from '@shared/types/library'
import type { RequestSummary } from '@shared/types/requests'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { ReleaseSearchMedia } from '@/components/release-search-dialog'
import { type ReleaseSearchPreview, ReleaseSearchRunDialog } from '@/components/release-search-run-dialog'
import { useMediaDetails } from '@/hooks/use-media-queries'
import { useBookDetails, useMusicAlbumPage } from '@/hooks/use-resource-queries'
import { getTmdbLanguage } from '@/i18n'
import {
  getBookReleaseSearchContext,
  getMediaReleaseSearchContext,
  getMusicReleaseSearchContext,
} from '@/lib/release-search-context'

type Requested = Pick<RequestSummary, 'mediaKey' | 'bookFormat'>

type RequestReleaseTarget =
  | { kind: 'video'; mediaKind: MediaKind; tmdbId: number }
  | { kind: 'book'; bookFormat: Extract<BookFormat, 'ebook' | 'audiobook'> }
  | { kind: 'album' }

function requestReleaseTarget(request: Requested): RequestReleaseTarget | null {
  const tmdb = parseTmdbMediaKey(request.mediaKey)
  if (tmdb) return { kind: 'video', mediaKind: tmdb.kind, tmdbId: tmdb.tmdbId }
  if (getMediaKeyLibraryKind(request.mediaKey) === 'book') {
    return { kind: 'book', bookFormat: request.bookFormat === 'audiobook' ? 'audiobook' : 'ebook' }
  }
  if (musicRequestTarget(request.mediaKey) === 'album') return { kind: 'album' }
  return null
}

export function canSearchRequestReleases(request: Requested): boolean {
  return requestReleaseTarget(request) !== null
}

export function RequestReleaseDialog({ request, onClose }: { request: RequestSummary; onClose: () => void }) {
  const { t } = useTranslation()
  const { context, failed } = useRequestReleaseSearchContext(request)
  const preview = useMemo(() => requestReleasePreview(request), [request])
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    if (!failed) return
    toast.error(t('releaseSearchDetailsFailed'))
    close.current()
  }, [failed, t])

  return <ReleaseSearchRunDialog context={context} preview={preview} requestId={request.id} onClose={onClose} />
}

function useRequestReleaseSearchContext(request: RequestSummary) {
  const { i18n } = useTranslation()
  const language = getTmdbLanguage(i18n.language)
  const target = requestReleaseTarget(request)
  const video = useMediaDetails(
    target?.kind === 'video' ? target.mediaKind : 'movie',
    target?.kind === 'video' ? target.tmdbId : 0,
    language,
  )
  const book = useBookDetails(request.mediaKey, { enabled: target?.kind === 'book' })
  const album = useMusicAlbumPage(target?.kind === 'album' ? request.mediaKey : '')
  const { seasonNumber, mediaKey } = request
  const failed =
    target?.kind === 'video'
      ? video.isError
      : target?.kind === 'book'
        ? book.isError
        : target?.kind === 'album'
          ? Boolean(album.error)
          : false

  const context = useMemo(() => {
    if (target?.kind === 'video') {
      return video.data ? getMediaReleaseSearchContext(video.data, seasonNumber ?? undefined) : null
    }
    if (target?.kind === 'book') {
      return book.data ? getBookReleaseSearchContext(book.data, target.bookFormat, mediaKey) : null
    }
    if (target?.kind === 'album') {
      return album.album ? getMusicReleaseSearchContext(album.album, mediaKey) : null
    }
    return null
  }, [target, video.data, book.data, album.album, seasonNumber, mediaKey])

  return { context, failed }
}

function requestReleasePreview(request: RequestSummary): ReleaseSearchPreview {
  const media: ReleaseSearchMedia = {
    id: 0,
    kind: request.kind === 'tv' ? 'tv' : 'movie',
    title: request.title,
    originalTitle: request.title,
    overview: '',
    posterUrl: request.imageUrl,
    backdropUrl: null,
    releaseYear: request.year,
    rating: null,
    genres: [],
  }
  const displayQuery = [request.title, request.seasonNumber === null ? null : seasonSearchToken(request.seasonNumber)]
    .filter(Boolean)
    .join(' ')

  return {
    media,
    displayQuery,
    fulfilmentTarget: { kind: request.kind, seasonNumber: request.seasonNumber, bookFormat: request.bookFormat },
  }
}
