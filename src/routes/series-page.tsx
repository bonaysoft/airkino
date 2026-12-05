import { buildTmdbMediaKey } from '@shared/media-key'
import type {
  MediaDetails,
  MediaEpisode,
  MediaSeasonSummary,
  SeasonAvailability,
  TitleAvailability,
} from '@shared/types'
import { Bell, BellRing, CircleCheck, Clock3, Download, Play, Star, Video } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { RequestRefusal, useRequestComposer } from '@/components/requests/request-composer'
import { quotaRefusal } from '@/components/requests/request-status'
import { ExternalRatings } from '@/components/title/external-ratings'
import { PlaySplit } from '@/components/title/play-split'
import { SaveMarkIcon, SaveMarkMenu, saveMarkLabel } from '@/components/title/save-mark'
import { getPrimaryTrailer, VideoPlayerDialog } from '@/components/title/trailer-dialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useSeasonAvailability, useTitleAvailability } from '@/hooks/use-availability-queries'
import { useMediaDetails, useMediaExtras, useSeasonDetails } from '@/hooks/use-media-queries'
import { useSeriesPlayback } from '@/hooks/use-playback-queries'
import { useCreateRequest } from '@/hooks/use-request-queries'
import { useFollow, useSubscriptions, useUnfollow } from '@/hooks/use-subscription-queries'
import { getTmdbLanguage } from '@/i18n'
import { timeLeft } from '@/lib/players'
import {
  type EpisodeStatus,
  episodePlayback,
  episodeStatus,
  firstHeldSeason,
  hasAired,
  isAiring,
  latestAiredSeason,
  localToday,
  openSeasonRequest,
  orderedSeasons,
  seasonSummary,
  seriesStart,
  watchEpisodePath,
} from '@/lib/series'
import { canPlayInBrowser, percent, resolutionLabel, titleAction } from '@/lib/title-action'
import { cn } from '@/lib/utils'
import {
  ActionSibling,
  brandClassName,
  Credits,
  formatRuntime,
  MoreMenu,
  mergeMediaExtras,
  primaryClassName,
  QualityBadge,
  quietClassName,
  StageSkeleton,
  stageImage,
  TopBar,
  useClamped,
} from '@/routes/title-page'

/**
 * A series' title page (docs/redesign/prototypes/series.html): the stage with one primary action,
 * following new episodes, and the seasons with each episode's state.
 */
export function SeriesTitlePage() {
  const { id } = useParams()
  const { i18n, t } = useTranslation()
  const tmdbId = Number(id)
  const valid = Number.isInteger(tmdbId) && tmdbId > 0
  const language = getTmdbLanguage(i18n.language)
  const details = useMediaDetails('tv', tmdbId, language)
  const readyForExtras = Boolean(details.data && details.data.id === tmdbId && !details.isPlaceholderData)
  const extras = useMediaExtras('tv', tmdbId, language, { enabled: readyForExtras })
  const availability = useTitleAvailability(valid ? buildTmdbMediaKey('tv', tmdbId) : null)
  const media = details.data ? mergeMediaExtras(details.data, readyForExtras ? extras.data : undefined) : null

  if (!valid || (!media && !details.isLoading)) {
    return (
      <div className="relative grid min-h-[60vh] place-items-center px-4 pt-16 text-ink-2">
        <TopBar />
        {valid && details.error instanceof Error ? details.error.message : t('mediaNotFound')}
      </div>
    )
  }

  return (
    <div className="pb-16">
      {media ? (
        <>
          <SeriesStage
            media={media}
            availability={availability.data ?? undefined}
            availabilityLoading={availability.isLoading}
          />
          <Seasons media={media} availability={availability.data ?? undefined} />
        </>
      ) : (
        <StageSkeleton />
      )}
    </div>
  )
}

function SeriesStage({
  media,
  availability,
  availabilityLoading,
}: {
  media: MediaDetails
  availability: TitleAvailability | undefined
  availabilityLoading: boolean
}) {
  const { t } = useTranslation()
  const { requestItem } = useRequestComposer()
  const [overviewOpen, setOverviewOpen] = useState(false)
  const overviewRef = useRef<HTMLParagraphElement>(null)
  const overviewClamped = useClamped(overviewRef, media.overview)
  const [trailerOpen, setTrailerOpen] = useState(false)
  const trailer = getPrimaryTrailer(media)
  const airing = isAiring(media)
  const seasonCount = media.seasons.filter((season) => season.seasonNumber > 0).length
  const getSeasons = () => requestItem({ mediaKey: buildTmdbMediaKey('tv', media.id), kind: 'tv', title: media.title })
  const followSeries = useFollowSeries(media, availability)

  return (
    <section
      data-theme="dark"
      className="relative isolate flex min-h-[72vh] items-end bg-ground px-4 pb-8 text-ink sm:min-h-[78vh] sm:px-[56px] sm:pb-12"
    >
      {media.backdropUrl ? (
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-20 animate-[stage-reveal_1.6s_cubic-bezier(0.22,1,0.36,1)_both] bg-center bg-cover bg-no-repeat max-sm:bg-[62%_center]"
          style={{ backgroundImage: `url(${stageImage(media.backdropUrl)})` }}
        />
      ) : null}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[linear-gradient(0deg,var(--ground),var(--ground)_30%,color-mix(in_srgb,var(--ground)_82%,transparent)_55%,color-mix(in_srgb,var(--ground)_15%,transparent)_85%)] sm:bg-[linear-gradient(90deg,color-mix(in_srgb,var(--ground)_92%,transparent),color-mix(in_srgb,var(--ground)_60%,transparent)_38%,transparent_70%),linear-gradient(0deg,var(--ground),color-mix(in_srgb,var(--ground)_55%,transparent)_26%,transparent_55%)]"
      />
      <TopBar />

      <div className="w-full max-w-[640px]">
        <h1 className="mb-[18px] sm:mb-6">
          {media.logoUrl ? (
            <img
              src={media.logoUrl}
              alt={media.title}
              className="block max-h-[120px] w-[72%] object-contain object-bottom-left drop-shadow-[0_4px_24px_color-mix(in_srgb,var(--shadow)_50%,transparent)] sm:max-h-[150px] sm:w-[min(420px,80%)]"
            />
          ) : (
            <span className="block font-bold text-[44px] text-ink leading-[1.05] tracking-[-0.02em] sm:text-[64px]">
              {media.title}
            </span>
          )}
        </h1>

        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 font-medium text-[15px] text-ink-2 tabular-nums">
          {media.releaseYear ? <span>{media.releaseYear}</span> : null}
          {media.genres.length ? <span>{media.genres.slice(0, 2).join(' · ')}</span> : null}
          {seasonCount ? <span>{t('seasonsCount', { count: seasonCount })}</span> : null}
          {media.rating ? (
            <span className="inline-flex items-center gap-1.5 text-ink">
              <Star className="size-[15px] fill-in-flight text-in-flight" aria-hidden="true" />
              {media.rating.toFixed(1)}
            </span>
          ) : null}
          <ExternalRatings ratings={media.externalRatings} />
          {airing ? <QualityBadge>{t('seriesAiring')}</QualityBadge> : null}
        </div>

        <div className="mt-[26px] flex items-start gap-2 sm:items-center sm:gap-3">
          <SeriesPrimaryAction
            media={media}
            availability={availability}
            loading={availabilityLoading}
            onGet={getSeasons}
          />
          <SaveMarkMenu
            media={media}
            trigger={(status) => (
              <ActionSibling label={saveMarkLabel(status, t)} pressed={status !== 'none'}>
                <SaveMarkIcon status={status} className="size-[22px]" />
              </ActionSibling>
            )}
          />
          {airing ? <FollowButton availability={availability} followSeries={followSeries} /> : null}
          {trailer ? (
            <ActionSibling label={t('trailer')} className="max-sm:hidden" onClick={() => setTrailerOpen(true)}>
              <Video className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
            </ActionSibling>
          ) : null}
          <MoreMenu media={media} inLibrary={Boolean(availability?.seasons.length)}>
            {availability && availability.state !== 'none' ? (
              <DropdownMenuItem className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px]" onClick={getSeasons}>
                <Download strokeWidth={1.8} />
                {t('seriesGetSeasons')}
              </DropdownMenuItem>
            ) : null}
          </MoreMenu>
        </div>
        <RequestRefusal message={followSeries.refusal} className="mt-3" />

        {media.overview ? (
          <>
            <p
              ref={overviewRef}
              className={cn(
                'mt-6 max-w-[60ch] text-[15px] text-ink-2 leading-[1.65] sm:text-[17px]',
                !overviewOpen && 'max-sm:line-clamp-2 sm:line-clamp-3',
              )}
            >
              {media.overview}
            </p>
            {overviewClamped || overviewOpen ? (
              <button
                type="button"
                className="mt-1.5 font-semibold text-[14px] text-ink"
                onClick={() => setOverviewOpen((open) => !open)}
              >
                {overviewOpen ? t('showLess') : t('titleOverviewMore')}
              </button>
            ) : null}
          </>
        ) : null}

        <Credits media={media} />
      </div>
      {trailerOpen && trailer ? <VideoPlayerDialog video={trailer} onClose={() => setTrailerOpen(false)} /> : null}
    </section>
  )
}

/**
 * The series' one primary action (series.html): go on with the episode the member left off at, or
 * play the first episode in the library, or say where the series stands.
 */
function SeriesPrimaryAction({
  media,
  availability,
  loading,
  onGet,
}: {
  media: MediaDetails
  availability: TitleAvailability | undefined
  loading: boolean
  onGet: () => void
}) {
  const { t } = useTranslation()
  const held = availability?.state === 'available'
  const heldSeason = held ? firstHeldSeason(availability) : null
  const playback = useSeriesPlayback(held ? media.id : 0)
  const upNext = playback.data?.upNext ?? null
  const season = useSeasonAvailability(media.id, heldSeason)
  const upNextSeason = useSeasonAvailability(media.id, held && upNext ? upNext.seasonNumber : null)

  if (
    loading ||
    (held && playback.isLoading) ||
    (heldSeason !== null && season.isLoading) ||
    (held && upNext && upNextSeason.isLoading)
  ) {
    return <Skeleton className="h-[52px] w-48 rounded-xl max-sm:flex-1" />
  }

  const start = seriesStart({
    upNext,
    upNextSeason: upNextSeason.data ?? undefined,
    firstSeasonNumber: heldSeason,
    firstSeason: season.data ?? undefined,
  })
  if (start) {
    const numbers = { season: start.seasonNumber, episode: start.episodeNumber }
    const place = episodePlayback(playback.data?.episodes, start.seasonNumber, start.episodeNumber)
    return (
      <PlaySplit
        version={start.version}
        webPlayable={canPlayInBrowser(start.version)}
        watchHref={watchEpisodePath(media.id, start.seasonNumber, start.episodeNumber, start.version.id)}
        playback={
          place && start.resume ? { ...place, played: false, tracked: true, intro: null, credits: null } : undefined
        }
        label={t(start.resume ? 'seriesResumeEpisode' : 'seriesPlayEpisode', numbers)}
      />
    )
  }

  const action = titleAction(availability)
  switch (action.kind) {
    case 'playNow':
    case 'arriving': {
      // Episodes play while they download from their own rows below.
      const share = percent(action.progress)
      return (
        <span title={t('seriesArrivingHint')} className={cn(primaryClassName, quietClassName)}>
          <Download className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
          <span className="truncate tabular-nums">
            {share ? `${t('titleArriving')} · ${share}` : t('titleArriving')}
          </span>
        </span>
      )
    }
    case 'awaitingApproval':
      return (
        <span title={t('titleAwaitingApprovalHint')} className={cn(primaryClassName, quietClassName)}>
          <Clock3 className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
          {t('titleAwaitingApproval')}
        </span>
      )
    case 'awaitingRelease':
      return (
        <span title={t('titleAwaitingReleaseHint')} className={cn(primaryClassName, quietClassName)}>
          <Clock3 className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
          {t('titleAwaitingRelease')}
        </span>
      )
    default:
      return (
        <button type="button" onClick={onGet} className={cn(primaryClassName, brandClassName)}>
          <Download className="size-5 shrink-0" strokeWidth={2} aria-hidden="true" />
          {t('titleGet')}
        </button>
      )
  }
}

/**
 * Follow: new episodes are got as they air (series.html). Following rides on the member's
 * request for the newest season that has aired; turning it on without one requests that season.
 */
function FollowButton({
  availability,
  followSeries,
}: {
  availability: TitleAvailability | undefined
  followSeries: ReturnType<typeof useFollowSeries>
}) {
  const { t } = useTranslation()
  const { follow, pending } = followSeries
  const following = useSeriesFollowing(availability?.mediaKey ?? null)
  return (
    <ActionSibling
      label={t('follow')}
      title={following ? t('seriesFollowingHint') : t('seriesFollowHint')}
      pressed={following}
      aria-pressed={following}
      disabled={pending || !availability}
      onClick={() => follow(!following)}
    >
      {following ? (
        <BellRing className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
      ) : (
        <Bell className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
      )}
    </ActionSibling>
  )
}

/** Whether the member follows the series (ADR 0022). */
function useSeriesFollowing(mediaKey: string | null): boolean {
  const follows = useSubscriptions('series', mediaKey !== null)
  return Boolean(follows.data?.some((follow) => follow.subjectKey === mediaKey && follow.endedAt === null))
}

/**
 * Following a series: its later seasons are requested as they air, and its newest aired season is
 * requested now when nobody has. A refusal for the weekly quota is kept for the control to show beside it.
 */
function useFollowSeries(media: MediaDetails, availability: TitleAvailability | undefined) {
  const { t, i18n } = useTranslation()
  const followSubject = useFollow()
  const unfollow = useUnfollow()
  const create = useCreateRequest()
  const mediaKey = buildTmdbMediaKey('tv', media.id)
  const [refusal, setRefusal] = useState<string | null>(null)

  const follow = async (on: boolean) => {
    setRefusal(null)
    try {
      if (!on) {
        await unfollow.mutateAsync(mediaKey)
        toast.success(t('requestUnfollowed', { title: media.title }))
        return
      }
      await followSubject.mutateAsync({ subjectKey: mediaKey, mode: 'auto' })
      const latest = latestAiredSeason(media.seasons, localToday())
      const requested = availability?.requests.some(
        (request) => request.seasonNumber === latest && request.status !== 'rejected',
      )
      if (latest !== null && !requested) await create.mutateAsync({ mediaKey, seasonNumber: latest })
      toast.success(t('seriesFollowed', { title: media.title }))
    } catch (error) {
      const quota = quotaRefusal(error, t, i18n.language)
      if (quota) setRefusal(quota)
      else toast.error(error instanceof Error ? error.message : t('requestSubmitFailed'))
    }
  }

  return { follow, pending: followSubject.isPending || unfollow.isPending || create.isPending, refusal }
}

function FollowSeasonButton({
  media,
  availability,
}: {
  media: MediaDetails
  availability: TitleAvailability | undefined
}) {
  const { t } = useTranslation()
  const { follow, pending, refusal } = useFollowSeries(media, availability)
  return (
    <div className="mt-4">
      <button
        type="button"
        disabled={pending || !availability}
        onClick={() => follow(true)}
        className="inline-flex h-[38px] items-center gap-2 rounded-[10px] bg-brand px-4 font-semibold text-[14px] text-brand-ink disabled:opacity-60"
      >
        <Bell className="size-4" strokeWidth={2} aria-hidden="true" />
        {t('follow')}
      </button>
      <RequestRefusal message={refusal} className="mt-2.5" />
    </div>
  )
}

/** The season tabs and the chosen season's episodes; the chosen season is kept in the URL (?s=). */
function Seasons({ media, availability }: { media: MediaDetails; availability: TitleAvailability | undefined }) {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const today = localToday()
  const seasons = orderedSeasons(media.seasons)
  if (seasons.length === 0) return null

  const asked = Number(searchParams.get('s'))
  const fallback = firstHeldSeason(availability) ?? seasons[0]?.seasonNumber ?? 1
  const current =
    seasons.find((season) => searchParams.get('s') !== null && season.seasonNumber === asked) ??
    seasons.find((season) => season.seasonNumber === fallback) ??
    (seasons[0] as MediaSeasonSummary)

  const choose = (seasonNumber: number) =>
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params)
        next.set('s', String(seasonNumber))
        return next
      },
      { replace: true },
    )

  return (
    <section className="px-4 sm:px-[56px]" aria-label={t('seriesSeasons')}>
      <div className="flex gap-2 overflow-x-auto border-line border-b" role="tablist">
        {seasons.map((season) => {
          const selected = season.seasonNumber === current.seasonNumber
          return (
            <button
              key={season.seasonNumber}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => choose(season.seasonNumber)}
              className={cn(
                '-mb-px mr-[22px] shrink-0 border-b-2 border-transparent px-1 pt-3 pb-3.5 text-left',
                selected && 'border-ink',
              )}
            >
              <b className={cn('block font-bold text-[16px] text-ink-3', selected && 'text-ink')}>
                {seasonName(season, t)}
              </b>
              <span className="mt-[3px] block whitespace-nowrap text-[12px] text-ink-3 tabular-nums">
                {seasonSummaryLabel(seasonSummary(season, availability, today), t)}
              </span>
            </button>
          )
        })}
      </div>
      <SeasonEpisodes
        key={current.seasonNumber}
        media={media}
        season={current}
        availability={availability}
        today={today}
      />
    </section>
  )
}

function seasonName(season: MediaSeasonSummary, t: (key: string, options?: Record<string, unknown>) => string) {
  if (season.seasonNumber === 0) return t('specialSeason')
  return season.title || t('seasonNumber', { number: season.seasonNumber })
}

function seasonSummaryLabel(
  summary: ReturnType<typeof seasonSummary>,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  switch (summary.kind) {
    case 'notAired':
      return t('seriesNotAired')
    case 'all':
      return t('seriesSeasonAllHeld', { episodes: t('episodesCount', { count: summary.total }) })
    case 'some':
      return t('seriesSeasonSomeHeld', { episodes: t('episodesCount', { count: summary.total }), held: summary.held })
    default:
      return summary.total ? t('episodesCount', { count: summary.total }) : ''
  }
}

function SeasonEpisodes({
  media,
  season,
  availability,
  today,
}: {
  media: MediaDetails
  season: MediaSeasonSummary
  availability: TitleAvailability | undefined
  today: string
}) {
  const { i18n, t } = useTranslation()
  const details = useSeasonDetails(media.id, season.seasonNumber, getTmdbLanguage(i18n.language))
  const seasonAvailability = useSeasonAvailability(media.id, season.seasonNumber)
  const playback = useSeriesPlayback(media.id)
  const following = useSeriesFollowing(buildTmdbMediaKey('tv', media.id))

  if (!hasAired(season.airDate, today) && !seasonAvailability.data?.episodes.length) {
    return (
      <div className="py-12 text-[15px] text-ink-2 leading-[1.7]">
        <b className="mb-1.5 block text-[18px] text-ink">
          {t('seriesSeasonNotAiredTitle', { season: seasonName(season, t) })}
        </b>
        {following ? t('seriesNotAiredFollowing') : t('seriesNotAiredFollowHint')}
        {!following && isAiring(media) ? <FollowSeasonButton media={media} availability={availability} /> : null}
      </div>
    )
  }

  if (details.isLoading) {
    return (
      <div className="grid gap-4 py-4">
        {['a', 'b', 'c'].map((key) => (
          <Skeleton key={key} className="h-[120px] w-full bg-glass" />
        ))}
      </div>
    )
  }

  const episodes = details.data?.episodes ?? []
  return (
    <>
      <SeasonBar
        media={media}
        season={season}
        availability={availability}
        seasonAvailability={seasonAvailability.data ?? undefined}
      />
      <ol className="flex flex-col" aria-label={seasonName(season, t)}>
        {episodes.map((episode) => (
          <EpisodeRow
            key={episode.episodeNumber}
            seriesId={media.id}
            seasonNumber={season.seasonNumber}
            episode={episode}
            status={episodeStatus(
              episode,
              seasonAvailability.data ?? undefined,
              today,
              episodePlayback(playback.data?.episodes, season.seasonNumber, episode.episodeNumber),
            )}
          />
        ))}
      </ol>
      {episodes.length === 0 ? <p className="py-12 text-[15px] text-ink-2">{t('seasonNotFound')}</p> : null}
    </>
  )
}

/** Above a season nobody has asked for yet: get just this season. */
function SeasonBar({
  media,
  season,
  availability,
  seasonAvailability,
}: {
  media: MediaDetails
  season: MediaSeasonSummary
  availability: TitleAvailability | undefined
  seasonAvailability: SeasonAvailability | undefined
}) {
  const { t } = useTranslation()
  const { requestItem, refusalFor, pending } = useRequestComposer()
  if (!availability || !seasonAvailability || seasonAvailability.state !== 'none') return null
  if (openSeasonRequest(availability, season.seasonNumber)) return null
  return (
    <div className="flex flex-wrap items-center gap-3 pt-4 pb-1">
      <span className="text-[14px] text-ink-2">{t('seriesSeasonNotInLibrary')}</span>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          requestItem(
            {
              mediaKey: buildTmdbMediaKey('tv', media.id),
              kind: 'tv',
              title: media.title,
              seasonNumber: season.seasonNumber,
            },
            { inline: true },
          )
        }
        className="inline-flex h-[38px] items-center gap-2 rounded-[10px] bg-brand px-4 font-semibold text-[14px] text-brand-ink disabled:opacity-60"
      >
        <Download className="size-4" strokeWidth={2} aria-hidden="true" />
        {t('seriesGetSeason', { season: seasonName(season, t) })}
      </button>
      <RequestRefusal
        message={refusalFor({ mediaKey: buildTmdbMediaKey('tv', media.id), seasonNumber: season.seasonNumber })}
        className="w-full"
      />
    </div>
  )
}

const quietStatuses = new Set<EpisodeStatus['kind']>(['queued', 'awaitingApproval', 'notAired'])

function EpisodeRow({
  seriesId,
  seasonNumber,
  episode,
  status,
}: {
  seriesId: number
  seasonNumber: number
  episode: MediaEpisode
  status: EpisodeStatus
}) {
  const { t } = useTranslation()
  const href = episodeHref(seriesId, seasonNumber, episode.episodeNumber, status)
  const dim = quietStatuses.has(status.kind)
  const still = (
    <>
      {episode.stillUrl ? (
        <img
          src={episode.stillUrl}
          alt=""
          loading="lazy"
          className={cn('size-full object-cover', dim && 'opacity-45 grayscale-[.6]')}
        />
      ) : null}
      {status.kind === 'resume' && status.durationSeconds ? (
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-ink/20" aria-hidden="true">
          <i
            className="block h-full bg-ink"
            style={{ width: `${Math.min(100, Math.round((status.positionSeconds / status.durationSeconds) * 100))}%` }}
          />
        </span>
      ) : null}
      {href ? (
        <span className="absolute inset-0 grid place-items-center bg-shade/35 opacity-0 transition-opacity group-hover/episode:opacity-100">
          <Play className="size-[34px] fill-current text-ink" aria-hidden="true" />
        </span>
      ) : null}
    </>
  )
  const name = t('seriesEpisodeLabel', { episode: episode.episodeNumber, title: episode.title })

  return (
    <li
      aria-label={name}
      className="group/episode grid grid-cols-[120px_1fr] items-center gap-x-4 gap-y-3 border-line border-b py-4 sm:grid-cols-[256px_1fr_180px] sm:gap-6"
    >
      {href ? (
        <Link
          to={href}
          aria-label={t('seriesPlayEpisodeLabel', { title: name })}
          data-theme="dark"
          className="relative aspect-video overflow-hidden rounded-[10px] bg-ground-raise"
        >
          {still}
        </Link>
      ) : (
        <div data-theme="dark" className="relative aspect-video overflow-hidden rounded-[10px] bg-ground-raise">
          {still}
        </div>
      )}
      <div className="min-w-0">
        <h3 className="font-bold text-[15px] text-ink sm:text-[16px]">
          <span className="mr-2 font-semibold text-ink-3">
            {t('seriesEpisodeNumber', { number: episode.episodeNumber })}
          </span>
          {episode.title}
        </h3>
        <div className="mt-1 text-[13px] text-ink-3 tabular-nums">
          {[episode.runtime ? formatRuntime(episode.runtime, t) : null, episode.airDate].filter(Boolean).join(' · ')}
        </div>
        {episode.overview ? (
          <p className="mt-2 line-clamp-2 max-w-[70ch] text-[14px] text-ink-2 leading-[1.6]">{episode.overview}</p>
        ) : null}
      </div>
      <div className="col-span-2 flex flex-col items-start gap-2 text-[13px] text-ink-3 sm:col-span-1 sm:items-end sm:justify-self-end">
        <EpisodeStatusView status={status} href={href} />
      </div>
    </li>
  )
}

/** The web player's address for an episode row, when the row can play. */
function episodeHref(seriesId: number, seasonNumber: number, episodeNumber: number, status: EpisodeStatus) {
  switch (status.kind) {
    case 'playNow':
      return watchEpisodePath(seriesId, seasonNumber, episodeNumber)
    case 'play':
    case 'playExternal':
    case 'resume':
      return watchEpisodePath(seriesId, seasonNumber, episodeNumber, status.version.id)
    case 'watched':
      return status.version ? watchEpisodePath(seriesId, seasonNumber, episodeNumber, status.version.id) : null
    default:
      return null
  }
}

function EpisodeStatusView({ status, href }: { status: EpisodeStatus; href: string | null }) {
  const { t } = useTranslation()
  switch (status.kind) {
    case 'watched':
      return (
        <span className="inline-flex items-center gap-1.5 text-ink-2">
          <CircleCheck className="size-4" strokeWidth={1.8} aria-hidden="true" />
          {t('seriesEpisodeWatched')}
        </span>
      )
    case 'resume': {
      const left = status.durationSeconds ? timeLeft(status.positionSeconds, status.durationSeconds) : null
      const label = left
        ? t('seriesEpisodeResumeLeft', {
            left: left.hours ? t('timeHoursMinutes', left) : t('seriesMinutesShort', left),
          })
        : t('seriesEpisodeResume')
      return (
        <Link
          to={href ?? '#'}
          className="inline-flex h-[34px] items-center gap-[7px] whitespace-nowrap rounded-[9px] bg-brand px-3.5 font-bold text-[13px] text-brand-ink tabular-nums"
        >
          <Play className="size-3.5 fill-current" aria-hidden="true" />
          {label}
        </Link>
      )
    }
    case 'play':
    case 'playExternal': {
      const quality = resolutionLabel(status.version.quality, status.version.tech) ?? t('titleUnknownQuality')
      return (
        <span className="flex flex-wrap items-center gap-2 sm:justify-end">
          <span className="rounded-[5px] border border-ink/20 px-[7px] py-0.5 font-semibold text-[12px] text-ink-2">
            {quality}
          </span>
          {status.versionCount > 1 ? (
            <span className="rounded-[5px] border border-ink/20 px-[7px] py-0.5 font-semibold text-[12px] text-ink-2">
              {t('titleVersionCount', { count: status.versionCount })}
            </span>
          ) : null}
          {status.kind === 'playExternal' ? <span>{t('titleVersionExternal')}</span> : null}
        </span>
      )
    }
    case 'playNow': {
      const share = percent(status.progress)
      return (
        <>
          <Link
            to={href ?? '#'}
            title={t('titlePlayNowHint')}
            className="inline-flex h-[34px] items-center gap-[7px] whitespace-nowrap rounded-[9px] bg-brand px-3.5 font-bold text-[13px] text-brand-ink tabular-nums"
          >
            <Play className="size-3.5 fill-current" aria-hidden="true" />
            {share ? `${t('titlePlayNow')} · ${share}` : t('titlePlayNow')}
          </Link>
          <ProgressBar progress={status.progress} />
        </>
      )
    }
    case 'downloading': {
      const share = percent(status.progress)
      return (
        <>
          <span className="tabular-nums" title={t('titleArrivingHint')}>
            {share ? `${t('titleArriving')} · ${share}` : t('titleArriving')}
          </span>
          <ProgressBar progress={status.progress} />
        </>
      )
    }
    case 'queued':
      return <span>{t('seriesEpisodeQueued')}</span>
    case 'awaitingApproval':
      return <span>{t('titleAwaitingApproval')}</span>
    case 'notAired':
      return <span>{status.airDate ? t('seriesAirsOn', { date: status.airDate }) : t('seriesNotAired')}</span>
    default:
      return null
  }
}

function ProgressBar({ progress }: { progress: number | null }) {
  if (progress === null) return null
  return (
    <span className="block h-[3px] w-[120px] rounded-sm bg-ink/15" aria-hidden="true">
      <i className="block h-full rounded-sm bg-in-flight" style={{ width: `${Math.round(progress * 100)}%` }} />
    </span>
  )
}
