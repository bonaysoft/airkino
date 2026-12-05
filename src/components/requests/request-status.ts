import { bookAuthorIdFromKey } from '@shared/book-address'
import { musicRequestTarget, parseTmdbMediaKey } from '@shared/media-key'
import type { RequestKind, RequestQuotaProblem, RequestSummary } from '@shared/types'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import relativeTime from 'dayjs/plugin/relativeTime'
import { authorPath, bookPath } from '@/components/books/book-format'
import { albumPath, artistPath, songPath } from '@/components/music/music-format'
import { requestProgress } from '@/hooks/use-request-queries'
import { ApiError } from '@/lib/api'

dayjs.extend(relativeTime)

type Translate = (key: string, options?: Record<string, unknown>) => string

/** Where the requested item's page lives. */
export function requestHref(request: Pick<RequestSummary, 'kind' | 'mediaKey' | 'seasonNumber'>): string {
  if (request.kind === 'movie' || request.kind === 'tv') {
    const tmdbId = parseTmdbMediaKey(request.mediaKey)?.tmdbId
    if (request.kind === 'movie') return `/movies/${tmdbId}`
    return request.seasonNumber === null ? `/series/${tmdbId}` : `/series/${tmdbId}?s=${request.seasonNumber}`
  }
  const author = bookAuthorIdFromKey(request.mediaKey)
  if (author) return authorPath(author)
  if (request.kind === 'book') return bookPath(request.mediaKey)
  const target = musicRequestTarget(request.mediaKey)
  if (target === 'artist') return artistPath(request.mediaKey)
  if (target === 'song') return songPath(request.mediaKey) ?? '/music'
  return albumPath(request.mediaKey)
}

/** Where Play goes: the web player for a film, otherwise the item's page where its episodes or tracks play. */
export function requestPlayHref(request: Pick<RequestSummary, 'kind' | 'mediaKey' | 'seasonNumber'>): string {
  if (request.kind === 'movie') return `/watch/movie/${parseTmdbMediaKey(request.mediaKey)?.tmdbId}`
  return requestHref(request)
}

/** `Severance · Season 2`, or the title alone. */
export function requestScope(request: Pick<RequestSummary, 'seasonNumber' | 'kind'>, t: Translate): string | null {
  return request.kind === 'tv' && request.seasonNumber !== null
    ? t('requestSeasonNumber', { number: request.seasonNumber })
    : null
}

export function dateLocale(language: string): string {
  return language.toLowerCase().startsWith('zh') ? 'zh-cn' : 'en'
}

/** A day the member reads: today, or `Nov 12`. */
function shortDay(value: string, language: string, t: Translate): string {
  const day = dayjs(value).locale(dateLocale(language))
  if (day.isSame(dayjs(), 'day')) return t('requestToday')
  return day.format(t('requestDayFormat'))
}

/** How often a waiting request is searched again, as the member reads it. */
export function retryLabel(nextSearchAt: string | null, t: Translate): string | null {
  if (!nextSearchAt) return null
  return t('requestRetryAt', { time: dayjs(nextSearchAt).format('HH:mm') })
}

/**
 * The one status line a request shows (UX.md): where it stands in plain words, with the
 * percentage while it downloads. Never machinery for members.
 */
export function requestLine(request: RequestSummary, t: Translate, language: string): string {
  switch (request.stage) {
    case 'pending':
      return t('requestLinePending')
    case 'searching':
      return t('requestLineSearching')
    case 'waiting':
      if (request.fulfilmentMessage === 'not-released') return t('requestLineNotReleased')
      if (request.fulfilmentMessage === 'not-aired') return t('requestLineNotAired')
      return t('requestLineWaiting')
    case 'failed':
      return t('requestLineFailed')
    case 'downloading': {
      const progress = requestProgress(request)
      return progress === null ? t('requestLineArriving') : t('requestLineArrivingPercent', { percent: progress })
    }
    case 'completed':
      return t('requestLineAdded', { day: shortDay(request.updatedAt, language, t) })
    case 'rejected':
      return request.rejectionReason
        ? t('requestLineRejectedReason', { reason: request.rejectionReason })
        : t('requestLineRejected')
  }
}

/** The status line of a followed season: its next episode, or that it has not aired yet. */
export function followLine(request: RequestSummary, t: Translate, language: string): string {
  if (request.stage === 'downloading') return requestLine(request, t, language)
  if (request.followScope && request.kind === 'book') {
    return t(request.followScope === 'all' ? 'requestLineFollowingBooksAll' : 'requestLineFollowingBooksNew')
  }
  if (request.followScope)
    return t(request.followScope === 'all' ? 'requestLineFollowingAll' : 'requestLineFollowingNew')
  if (request.nextAirDate) return t('requestLineNextEpisode', { day: shortDay(request.nextAirDate, language, t) })
  if (request.fulfilmentMessage === 'not-aired') return t('requestLineNotAired')
  return t('requestLineFollowing')
}

/** Why automatic fulfilment could not start, for administrators. */
export function fulfilmentReason(request: RequestSummary, t: Translate): string {
  if (request.download?.status === 'failed') return t('fulfilmentDownloadFailed')
  return t(`fulfilment_${request.fulfilmentMessage ?? 'no-release'}`)
}

export function isAlert(request: RequestSummary): boolean {
  return request.stage === 'failed' || request.stage === 'rejected'
}

/**
 * Why a request was refused for the member's weekly quota, with when another fits; null for
 * any other failure.
 */
export function quotaRefusal(error: unknown, t: Translate, language: string): string | null {
  if (!(error instanceof ApiError) || error.problemType !== 'request-quota-exceeded') return null
  const { kind, limit, retryAt } = (error.problem ?? {}) as Partial<RequestQuotaProblem>
  return quotaUsedUp(kind ?? 'movie', limit ?? 0, retryAt ?? null, t, language)
}

/** That the weekly quota of a kind is used up, and when the next request fits (none for a quota of 0). */
export function quotaUsedUp(
  kind: RequestKind,
  limit: number,
  retryAt: string | null,
  t: Translate,
  language: string,
): string {
  const what = t(`requestQuotaKind_${kind}`)
  if (!retryAt || limit === 0) return t('requestQuotaNone', { what })
  const day = dayjs(retryAt).locale(dateLocale(language))
  return t('requestQuotaUsed', {
    what,
    limit,
    unit: t(`requestQuotaUnit_${kind}`),
    date: day.format(t('requestQuotaRetryFormat')),
  })
}
