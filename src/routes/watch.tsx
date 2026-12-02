import { buildTmdbMediaKey } from '@shared/media-key'
import { ArrowLeft, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { largestFile } from '@/components/downloads/download-player-dialog'
import { VideoPlayer } from '@/components/player/video-player'
import { useTitleAvailability } from '@/hooks/use-availability-queries'
import { useDownloadFiles } from '@/hooks/use-download-task-queries'
import { useMediaDetails } from '@/hooks/use-media-queries'
import { getTmdbLanguage } from '@/i18n'
import { titleAction } from '@/lib/title-action'

/**
 * The web player's page for a film: the chosen version from the library, or the download that
 * brings it while it runs. It hosts the browser's own player until the complete player (R4).
 */
export function WatchMoviePage() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const { i18n, t } = useTranslation()
  const tmdbId = Number(id)
  const valid = Number.isInteger(tmdbId) && tmdbId > 0
  const details = useMediaDetails('movie', tmdbId, getTmdbLanguage(i18n.language))
  const availability = useTitleAvailability(valid ? buildTmdbMediaKey('movie', tmdbId) : null)
  const action = availability.data ? titleAction(availability.data, searchParams.get('file')) : null
  const downloadId = action?.kind === 'playNow' ? action.download.id : null
  const downloadFiles = useDownloadFiles(downloadId)
  const title = details.data?.title ?? ''

  let body: ReactNode
  if (action?.kind === 'play') {
    body = (
      <VideoPlayer key={action.version.id} src={action.version.links.stream} label={title || action.version.fileName} />
    )
  } else if (action?.kind === 'playExternal') {
    // The browser cannot play this version; the title page offers the external player instead.
    body = (
      <Notice>
        <p>{t('watchNeedsExternalPlayer')}</p>
        <Link to={`/movies/${tmdbId}`} className="mt-4 inline-block font-semibold text-ink underline">
          {t('watchBackToTitle')}
        </Link>
      </Notice>
    )
  } else if (action?.kind === 'playNow') {
    const file = largestFile(downloadFiles.data ?? [])
    body = file ? (
      <VideoPlayer key={file.links.stream} src={file.links.stream} label={title || file.path} />
    ) : downloadFiles.error ? (
      <Notice>{t('playerUnavailable')}</Notice>
    ) : (
      <Preparing />
    )
  } else if (!valid || (action && !availability.isLoading)) {
    body = (
      <Notice>
        <p>{t('watchUnavailable')}</p>
        {valid ? (
          <Link to={`/movies/${tmdbId}`} className="mt-4 inline-block font-semibold text-ink underline">
            {t('watchBackToTitle')}
          </Link>
        ) : null}
      </Notice>
    )
  } else {
    body = <Preparing />
  }

  return (
    <div className="flex min-h-dvh flex-col bg-black text-ink">
      <WatchTopBar title={title} />
      <main className="flex flex-1 items-center justify-center px-0 pb-6 sm:px-8">
        <div className="w-full max-w-[min(1600px,calc((100dvh-120px)*16/9))]">{body}</div>
      </main>
    </div>
  )
}

function WatchTopBar({ title }: { title: string }) {
  const navigate = useNavigate()
  const { t } = useTranslation()
  return (
    <header className="flex items-center gap-3 px-4 py-4 sm:px-8">
      <button
        type="button"
        onClick={() => navigate(-1)}
        aria-label={t('back')}
        className="grid size-[38px] shrink-0 place-items-center rounded-full bg-glass text-ink transition-colors hover:bg-glass-hover"
      >
        <ArrowLeft className="size-[18px]" strokeWidth={1.8} />
      </button>
      <h1 className="truncate font-bold text-[17px]">{title}</h1>
    </header>
  )
}

function Preparing() {
  const { t } = useTranslation()
  return (
    <div className="flex aspect-video w-full items-center justify-center gap-2 rounded-lg bg-ground-raise text-ink-2 text-sm">
      <LoaderCircle className="size-4 animate-spin" />
      {t('watchPreparing')}
    </div>
  )
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="grid aspect-video w-full place-items-center rounded-lg bg-ground-raise p-6 text-center text-ink-2"
    >
      <div>{children}</div>
    </div>
  )
}
