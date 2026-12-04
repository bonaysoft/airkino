import { buildTmdbMediaKey } from '@shared/media-key'
import { ArrowLeft, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import { largestFile } from '@/components/downloads/download-player-dialog'
import { type EpisodeEntry, WebPlayer } from '@/components/player/web-player'
import { useSeasonAvailability, useTitleAvailability } from '@/hooks/use-availability-queries'
import { useDownloadFiles } from '@/hooks/use-download-task-queries'
import { useLeaveBack } from '@/hooks/use-leave-back'
import { useMediaDetails, useSeasonDetails } from '@/hooks/use-media-queries'
import { useFileSubtitles, usePlayback } from '@/hooks/use-playback-queries'
import { getTmdbLanguage } from '@/i18n'
import { episodePlay, episodeWatchPath, nextPlayableEpisode, playsOnWeb } from '@/lib/episode-play'
import { nextInQueue } from '@/lib/play-queue'
import { titleAction } from '@/lib/title-action'

/**
 * The web player's page for a film: the chosen version from the library, or the download that
 * brings it while it runs. A version the browser cannot play has no web player.
 */
export function WatchMoviePage() {
  const { id } = useParams()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { i18n, t } = useTranslation()
  const tmdbId = Number(id)
  const valid = Number.isInteger(tmdbId) && tmdbId > 0
  const details = useMediaDetails('movie', tmdbId, getTmdbLanguage(i18n.language))
  const availability = useTitleAvailability(valid ? buildTmdbMediaKey('movie', tmdbId) : null)
  const action = availability.data ? titleAction(availability.data, searchParams.get('file')) : null
  const downloadId = action?.kind === 'playNow' ? action.download.id : null
  const downloadFiles = useDownloadFiles(downloadId)
  const playback = usePlayback(valid && action ? { kind: 'movie', tmdbId } : null)
  const subtitles = useFileSubtitles(action?.kind === 'play' ? action.version.id : null)
  const title = details.data?.title ?? ''
  const backHref = `/movies/${tmdbId}`
  const poster = details.data?.backdropUrl ?? null
  const next = queuedNext(searchParams.get('queue'), location.pathname)

  if (action?.kind === 'play' || action?.kind === 'playNow') {
    if (playback.isPending) return <Preparing title={title} backHref={backHref} />
    if (action.kind === 'play') {
      return (
        <WebPlayer
          key={action.version.links.stream}
          src={action.version.links.stream}
          fileId={action.version.id}
          title={title || action.version.fileName}
          poster={poster}
          playbackTitle={{ kind: 'movie', tmdbId }}
          playback={playback.data ?? null}
          subtitles={subtitles.data ?? []}
          next={next}
          backHref={backHref}
        />
      )
    }
    const file = largestFile(downloadFiles.data ?? [])
    if (file) {
      return (
        <WebPlayer
          key={file.links.stream}
          src={file.links.stream}
          title={title || file.path}
          poster={poster}
          playbackTitle={{ kind: 'movie', tmdbId }}
          playback={playback.data ?? null}
          subtitles={[]}
          live={{ progress: action.progress }}
          next={next}
          backHref={backHref}
        />
      )
    }
    if (!downloadFiles.error) return <Preparing title={title} backHref={backHref} />
    return (
      <Notice title={title} backHref={backHref}>
        {t('playerUnavailable')}
      </Notice>
    )
  }

  if (action?.kind === 'playExternal') {
    // The browser cannot play this version; the title page offers the external players instead.
    return (
      <Notice title={title} backHref={backHref}>
        <p>{t('watchNeedsExternalPlayer')}</p>
        <BackLink to={backHref}>{t('watchBackToTitle')}</BackLink>
      </Notice>
    )
  }

  if (!valid || (action && !availability.isLoading)) {
    return (
      <Notice title={title} backHref={backHref}>
        <p>{t('watchUnavailable')}</p>
        {valid ? <BackLink to={backHref}>{t('watchBackToTitle')}</BackLink> : null}
      </Notice>
    )
  }
  return <Preparing title={title} backHref={backHref} />
}

/**
 * The web player's page for an episode, with the next playable episode at the credits and the
 * season's episodes in a list.
 */
export function WatchEpisodePage() {
  const params = useParams()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { i18n, t } = useTranslation()
  const language = getTmdbLanguage(i18n.language)
  const tmdbId = Number(params.id)
  const seasonNumber = Number(params.season)
  const episodeNumber = Number(params.episode)
  const valid =
    Number.isInteger(tmdbId) &&
    tmdbId > 0 &&
    Number.isInteger(seasonNumber) &&
    seasonNumber >= 0 &&
    Number.isInteger(episodeNumber) &&
    episodeNumber >= 0
  const series = useMediaDetails('tv', valid ? tmdbId : 0, language)
  const seasonDetails = useSeasonDetails(valid ? tmdbId : 0, seasonNumber, language)
  const season = useSeasonAvailability(valid ? tmdbId : 0, valid ? seasonNumber : null)
  const play = episodePlay(season.data, episodeNumber, searchParams.get('file'))
  const nextInSeason = nextPlayableEpisode(season.data, episodeNumber)
  // At the end of a season, the next one's first playable episode follows.
  const nextSeason = useSeasonAvailability(
    valid ? tmdbId : 0,
    valid && season.data && nextInSeason === null ? seasonNumber + 1 : null,
  )
  const nextSeasonFirst = nextInSeason === null ? nextPlayableEpisode(nextSeason.data, -1) : null
  const playbackTitle = valid ? ({ kind: 'episode', tmdbId, seasonNumber, episodeNumber } as const) : null
  const playback = usePlayback(playsOnWeb(play) ? playbackTitle : null)
  const subtitles = useFileSubtitles(play.kind === 'play' ? play.version.id : null)

  const seriesTitle = series.data?.title ?? ''
  const episode = seasonDetails.data?.episodes.find((candidate) => candidate.episodeNumber === episodeNumber)
  const subtitle = [t('playerSeasonEpisode', { season: seasonNumber, episode: episodeNumber }), episode?.title]
    .filter(Boolean)
    .join(' · ')
  const backHref = `/series/${tmdbId}?s=${seasonNumber}`

  // In a playlist's queue, the playlist decides what comes next.
  let next = queuedNext(searchParams.get('queue'), location.pathname)
  if (next === null && nextInSeason !== null) {
    const details = seasonDetails.data?.episodes.find((candidate) => candidate.episodeNumber === nextInSeason)
    next = {
      label: [t('playerEpisodeNumber', { episode: nextInSeason }), details?.title].filter(Boolean).join(' · '),
      stillUrl: details?.stillUrl ?? null,
      href: episodeWatchPath(tmdbId, seasonNumber, nextInSeason),
    }
  } else if (next === null && nextSeasonFirst !== null) {
    next = {
      label: t('playerSeasonEpisode', { season: seasonNumber + 1, episode: nextSeasonFirst }),
      stillUrl: null,
      href: episodeWatchPath(tmdbId, seasonNumber + 1, nextSeasonFirst),
    }
  }

  const episodes: EpisodeEntry[] = (seasonDetails.data?.episodes ?? []).map((candidate) => ({
    episodeNumber: candidate.episodeNumber,
    label: [t('playerEpisodeNumber', { episode: candidate.episodeNumber }), candidate.title]
      .filter(Boolean)
      .join(' · '),
    href: playsOnWeb(episodePlay(season.data, candidate.episodeNumber))
      ? episodeWatchPath(tmdbId, seasonNumber, candidate.episodeNumber)
      : null,
    current: candidate.episodeNumber === episodeNumber,
  }))

  if (play.kind === 'play' || play.kind === 'playNow') {
    if (playback.isPending) return <Preparing title={seriesTitle} backHref={backHref} />
    const src = play.kind === 'play' ? play.version.links.stream : play.stream
    return (
      <WebPlayer
        key={src}
        src={src}
        fileId={play.kind === 'play' ? play.version.id : null}
        title={seriesTitle}
        subtitle={subtitle}
        poster={episode?.stillUrl ?? series.data?.backdropUrl ?? null}
        playbackTitle={playbackTitle}
        playback={playback.data ?? null}
        subtitles={play.kind === 'play' ? (subtitles.data ?? []) : []}
        live={play.kind === 'playNow' ? { progress: play.progress } : null}
        next={next}
        episodes={episodes}
        backHref={backHref}
      />
    )
  }
  if (play.kind === 'playExternal') {
    return (
      <Notice title={seriesTitle} backHref={backHref}>
        <p>{t('watchNeedsExternalPlayer')}</p>
        <BackLink to={backHref}>{t('watchBackToSeries')}</BackLink>
      </Notice>
    )
  }
  if (!valid || (!season.isPending && !season.isFetching)) {
    return (
      <Notice title={seriesTitle} backHref={backHref}>
        <p>{t('watchUnavailable')}</p>
        {valid ? <BackLink to={backHref}>{t('watchBackToSeries')}</BackLink> : null}
      </Notice>
    )
  }
  return <Preparing title={seriesTitle} backHref={backHref} />
}

function queuedNext(queueId: string | null, pathname: string) {
  const queued = nextInQueue(queueId, pathname)
  return queued ? { label: queued.label, stillUrl: queued.stillUrl, href: queued.path } : null
}

function WatchShell({ title, backHref, children }: { title: string; backHref: string; children: ReactNode }) {
  const { t } = useTranslation()
  const leaveBack = useLeaveBack()
  return (
    <div data-theme="dark" className="flex min-h-dvh flex-col bg-shade text-ink">
      <header className="flex items-center gap-3 px-4 py-4 sm:px-8">
        <Link
          to={backHref}
          replace
          onClick={leaveBack}
          aria-label={t('back')}
          className="grid size-[38px] shrink-0 place-items-center rounded-full bg-glass text-ink transition-colors hover:bg-glass-hover"
        >
          <ArrowLeft className="size-[18px]" strokeWidth={1.8} />
        </Link>
        <h1 className="truncate font-bold text-[17px]">{title}</h1>
      </header>
      <main className="flex flex-1 items-center justify-center px-0 pb-6 sm:px-8">
        <div className="w-full max-w-[min(1600px,calc((100dvh-120px)*16/9))]">{children}</div>
      </main>
    </div>
  )
}

function Preparing({ title, backHref }: { title: string; backHref: string }) {
  const { t } = useTranslation()
  return (
    <WatchShell title={title} backHref={backHref}>
      <div className="flex aspect-video w-full items-center justify-center gap-2 rounded-lg bg-ground-raise text-ink-2 text-sm">
        <LoaderCircle className="size-4 animate-spin" />
        {t('watchPreparing')}
      </div>
    </WatchShell>
  )
}

function Notice({ title, backHref, children }: { title: string; backHref: string; children: ReactNode }) {
  return (
    <WatchShell title={title} backHref={backHref}>
      <div
        role="status"
        className="grid aspect-video w-full place-items-center rounded-lg bg-ground-raise p-6 text-center text-ink-2"
      >
        <div>{children}</div>
      </div>
    </WatchShell>
  )
}

function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="mt-4 inline-block font-semibold text-ink underline">
      {children}
    </Link>
  )
}
