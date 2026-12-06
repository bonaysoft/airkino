import type { StorageScanFile, StorageScanFileCandidate, StorageScanFileMatch } from '@shared/types/library'
import type { MediaSearchItem } from '@shared/types/metadata'
import type { StorageScanFileMedia, StorageSummary } from '@shared/types/storage'
import { LoaderCircle } from 'lucide-react'
import { type FormEvent, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { AdminGlyph } from '@/components/admin/admin-glyphs'
import {
  AdminBar,
  AdminMain,
  adminButtonClass,
  adminButtonLightClass,
  formatSize,
  spokenDay,
} from '@/components/admin/admin-ui'
import { Segments } from '@/components/title/films-chrome'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useMediaSearch } from '@/hooks/use-media-queries'
import {
  useMatchScanFile,
  useScanFileCandidates,
  useSkipScanFile,
  useUnidentifiedFiles,
} from '@/hooks/use-storage-queries'
import { getTmdbLanguage } from '@/i18n'
import { cn } from '@/lib/utils'

type Translate = (key: string, options?: Record<string, unknown>) => string
type MatchKind = 'movie' | 'tv'

interface Choice {
  media: MediaSearchItem
  reason: string | null
}

/**
 * The match workspace (admin-storages.html?match=1, G19): the files scans could not identify on
 * the left, the selected file's guesses on the right with poster and reason. Matching moves the
 * file into the library; skipping keeps later scans from offering it again.
 */
export function StorageMatchWorkspace({ storages }: { storages: StorageSummary[] }) {
  const { t, i18n } = useTranslation()
  const [searchParams] = useSearchParams()
  const storageId = searchParams.get('storage') ?? undefined
  const files = useUnidentifiedFiles(storageId)
  const items = files.data ?? []
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = items.find((file) => file.id === selectedId) ?? items[0] ?? null
  const storageName = storageId ? (storages.find((storage) => storage.id === storageId)?.name ?? null) : null
  const latest = items.reduce((value, file) => (file.scannedAt > value ? file.scannedAt : value), '')

  /** After a file leaves the list, the one below it is selected (or the one above, at the end). */
  function selectAfter(file: StorageScanFile) {
    const index = items.findIndex((item) => item.id === file.id)
    const next = items[index + 1] ?? items[index - 1] ?? null
    setSelectedId(next?.id ?? null)
  }

  return (
    <>
      <AdminBar title={t('matchPageTitle')} />
      <AdminMain>
        <div className="mb-[18px] flex flex-wrap items-center gap-3">
          <Link to="/admin/storages" className={adminButtonClass}>
            <AdminGlyph name="back" />
            {t('storages')}
          </Link>
          {files.isSuccess ? (
            <span className="text-[14px] text-ink-2">
              {[
                storageName ?? t('matchAllStorages'),
                latest ? t('matchScanDay', { day: spokenDay(latest, t, i18n.language) }) : null,
                t('matchFileCount', { count: items.length }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          ) : null}
        </div>
        {files.isLoading ? <Skeleton className="h-[560px] rounded-2xl" /> : null}
        {files.error ? (
          <p role="alert" className="text-danger text-sm">
            {files.error instanceof Error ? files.error.message : t('matchLoadFailed')}
          </p>
        ) : null}
        {files.isSuccess && items.length === 0 ? (
          <Empty className="min-h-[280px] rounded-2xl border border-line">
            <EmptyHeader>
              <EmptyTitle>{t('matchEmptyTitle')}</EmptyTitle>
              <EmptyDescription>{t('matchEmptyDescription')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        {selected ? (
          <div className="grid min-h-[560px] overflow-hidden rounded-2xl border border-line bg-ground-raise lg:grid-cols-[380px_minmax(0,1fr)]">
            <ul
              aria-label={t('matchFiles')}
              className="max-h-[320px] overflow-y-auto border-line border-b lg:max-h-[720px] lg:border-r lg:border-b-0"
            >
              {items.map((file) => (
                <li key={file.id}>
                  <button
                    type="button"
                    aria-current={file.id === selected.id ? 'true' : undefined}
                    onClick={() => setSelectedId(file.id)}
                    className={cn(
                      'block w-full border-line border-b px-[18px] py-3.5 text-left hover:bg-glass',
                      file.id === selected.id && 'bg-glass-hover hover:bg-glass-hover',
                    )}
                  >
                    <code className="block truncate font-medium font-mono text-[13px] text-ink">{file.name}</code>
                    <small className="mt-[5px] flex gap-2 text-[12px] text-ink-3">
                      <span className="shrink-0 tabular-nums">{formatSize(file.sizeBytes)}</span>
                      <span className="truncate">{folderOf(file.path)}</span>
                      {file.guessed ? <span className="shrink-0 text-ready">{t('matchHasGuess')}</span> : null}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
            <MatchPanel key={selected.id} file={selected} onResolved={() => selectAfter(selected)} />
          </div>
        ) : null}
      </AdminMain>
    </>
  )
}

function MatchPanel({ file, onResolved }: { file: StorageScanFile; onResolved: () => void }) {
  const { t, i18n } = useTranslation()
  const candidates = useScanFileCandidates(file.id)
  const best = candidates.data?.find((candidate) => candidate.best)
  const [kind, setKind] = useState<MatchKind>(file.collectionType === 'tvshows' ? 'tv' : 'movie')
  const [query, setQuery] = useState<string | null>(null)
  const [searched, setSearched] = useState<string | null>(null)
  const [chosen, setChosen] = useState<MediaSearchItem | null>(null)
  const [season, setSeason] = useState(String(file.guess.seasonNumber ?? 1))
  const [episode, setEpisode] = useState(String(file.guess.episodeNumber ?? 1))
  const search = useMediaSearch(searched ?? '', getTmdbLanguage(i18n.language), { enabled: searched !== null })
  const match = useMatchScanFile()
  const skip = useSkipScanFile()

  // The system's best guess starts chosen, with its kind, and its title fills the search box.
  useEffect(() => {
    if (!best) return
    setChosen((current) => current ?? best.media)
    setKind(best.media.kind === 'tv' ? 'tv' : 'movie')
  }, [best])
  const searchValue = query ?? (candidates.isSuccess ? (best?.media.title ?? file.guess.title) : '')

  const choices: Choice[] = useMemo(() => {
    const all: Choice[] =
      searched === null
        ? (candidates.data ?? []).map((candidate) => ({
            media: candidate.media,
            reason: candidateReason(candidate, file, t),
          }))
        : (search.data ?? []).map((media) => ({ media, reason: null }))
    return all.filter((choice) => choice.media.kind === kind)
  }, [candidates.data, search.data, searched, kind, file, t])
  const loading = searched === null ? candidates.isLoading : search.isLoading

  const seasonNumber = Number(season)
  const episodeNumber = Number(episode)
  const episodeValid =
    Number.isInteger(seasonNumber) && seasonNumber >= 0 && Number.isInteger(episodeNumber) && episodeNumber >= 1
  const target: StorageScanFileMatch | null =
    chosen && chosen.kind === kind
      ? kind === 'movie'
        ? { kind: 'movie', tmdbId: chosen.id }
        : episodeValid
          ? { kind: 'tv', tmdbId: chosen.id, seasonNumber, episodeNumber }
          : null
      : null
  const busy = match.isPending || skip.isPending

  /** Enter searches TMDB for what the box holds; an empty box goes back to the system's guesses. */
  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = searchValue.trim()
    setSearched(value ? value : null)
  }

  function resolve(action: 'match' | 'skip') {
    const done = {
      onSuccess: () => {
        toast.success(action === 'match' ? t('matchDone', { title: chosen?.title ?? '' }) : t('matchSkipped'))
        onResolved()
      },
      onError: (error: Error) => toast.error(error.message || t('matchFailed')),
    }
    if (action === 'skip') skip.mutate(file.id, done)
    else if (target) match.mutate({ fileId: file.id, match: target }, done)
  }

  const facts = [formatSize(file.sizeBytes), ...mediaFacts(file.media, t)]

  return (
    <section aria-label={file.name} className="flex min-w-0 flex-col gap-[18px] px-4 py-5 sm:px-7 sm:py-6">
      <div className="rounded-xl bg-ground/60 px-4 py-3.5 text-[13px] text-ink-2 leading-[1.8]">
        <code className="break-all font-medium font-mono text-ink">{`/${file.path.replace(/^\/+/u, '')}`}</code>
        <br />
        <span className="tabular-nums">{facts.join(' · ')}</span>
      </div>
      <form onSubmit={submitSearch} className="flex flex-wrap items-center gap-2">
        <Segments
          label={t('matchKind')}
          value={kind}
          options={[
            { value: 'movie', label: t('matchKind_movie') },
            { value: 'tv', label: t('matchKind_tv') },
          ]}
          onChange={(value: MatchKind) => setKind(value)}
        />
        <input
          value={searchValue}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('matchSearchPlaceholder')}
          aria-label={t('matchSearchPlaceholder')}
          enterKeyHint="search"
          className="h-9 min-w-[200px] flex-1 rounded-[9px] border border-line bg-ground/50 px-3 font-medium text-[14px] text-ink outline-none placeholder:text-ink-3 focus-visible:border-ink/35"
        />
      </form>
      {kind === 'tv' ? (
        <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-2">
          <label className="flex items-center gap-2">
            {t('matchSeason')}
            <input
              type="number"
              min={0}
              value={season}
              onChange={(event) => setSeason(event.target.value)}
              className="h-[34px] w-20 rounded-[9px] border border-line bg-ground/50 px-2.5 text-ink tabular-nums outline-none"
            />
          </label>
          <label className="flex items-center gap-2">
            {t('matchEpisode')}
            <input
              type="number"
              min={1}
              value={episode}
              onChange={(event) => setEpisode(event.target.value)}
              className="h-[34px] w-20 rounded-[9px] border border-line bg-ground/50 px-2.5 text-ink tabular-nums outline-none"
            />
          </label>
        </div>
      ) : null}
      {searched !== null && search.error ? (
        <p role="alert" className="py-10 text-center text-danger text-[14px]">
          {search.error instanceof Error && search.error.message ? search.error.message : t('matchSearchFailed')}
        </p>
      ) : loading ? (
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="aspect-[2/3] rounded-xl" />
          ))}
        </div>
      ) : choices.length === 0 ? (
        <p className="py-10 text-center text-[14px] text-ink-3">
          {searched === null ? t('matchNoGuesses') : t('matchNoResults')}
        </p>
      ) : (
        <div>
          <h3 className="mb-2.5 text-[13px] text-ink-3">
            {searched === null ? t('matchGuesses') : t('matchSearchResults', { query: searched })}
          </h3>
          <ul className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
            {choices.map((choice) => {
              const on = chosen?.id === choice.media.id && chosen.kind === choice.media.kind
              return (
                <li key={`${choice.media.kind}:${choice.media.id}`}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setChosen(choice.media)}
                    className={cn(
                      'block w-full rounded-xl border border-line p-2.5 text-left hover:border-ink/30',
                      on && 'border-brand bg-brand/6 hover:border-brand',
                    )}
                  >
                    <span className="block aspect-[2/3] overflow-hidden rounded-[7px] bg-glass">
                      {choice.media.posterUrl ? (
                        <img src={choice.media.posterUrl} alt="" className="size-full object-cover" />
                      ) : null}
                    </span>
                    <b className="mt-2 block truncate font-semibold text-[14px] text-ink">{choice.media.title}</b>
                    <small className="mt-0.5 block text-[12px] text-ink-3">
                      {t(`matchKind_${choice.media.kind === 'tv' ? 'tv' : 'movie'}`)}
                      {choice.media.releaseYear ? ` · ${choice.media.releaseYear}` : ''}
                    </small>
                    {choice.reason ? (
                      <span className="mt-1.5 block text-[12px] text-ready">{choice.reason}</span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <div className="mt-auto flex flex-wrap gap-2.5 border-line border-t pt-2">
        <button type="button" className={adminButtonClass} disabled={busy} onClick={() => resolve('skip')}>
          {skip.isPending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
          {t('matchSkip')}
        </button>
        <span className="flex-1" />
        <button
          type="button"
          className={adminButtonLightClass}
          disabled={!target || busy}
          onClick={() => resolve('match')}
        >
          {match.isPending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
          {t('matchSubmit')}
        </button>
      </div>
    </section>
  )
}

/** Why the system offers a candidate, as the prototype words it. */
function candidateReason(candidate: StorageScanFileCandidate, file: StorageScanFile, t: Translate): string {
  const kind = candidate.media.kind === 'tv' ? 'tv' : 'movie'
  const folder = parentFolder(file.path)
  if (
    (candidate.reason === 'title' || candidate.reason === 'title_and_year') &&
    file.collectionType === 'tvshows' &&
    folder &&
    sameTitle(folder, file.guess.title)
  ) {
    return t('matchReason_folder', { folder })
  }
  if (candidate.reason === 'year') return t(`matchReason_year_${kind}`)
  return t(`matchReason_${candidate.reason}`)
}

/** What the storage reports about the video, in the order the prototype lists it; nothing is guessed. */
export function mediaFacts(media: StorageScanFileMedia | null, t: Translate): string[] {
  if (!media) return []
  const facts: string[] = []
  if (media.width && media.height) facts.push(`${media.width}×${media.height}`)
  if (media.videoCodec) facts.push(media.videoCodec)
  const channels = media.audioChannels ? (CHANNEL_LAYOUTS[media.audioChannels] ?? `${media.audioChannels}ch`) : null
  const audio = [media.audioCodec, channels].filter(Boolean).join(' ')
  if (audio) facts.push(audio)
  if (media.durationSeconds) facts.push(formatDuration(media.durationSeconds, t))
  return facts
}

const CHANNEL_LAYOUTS: Record<number, string> = { 1: '1.0', 2: '2.0', 6: '5.1', 8: '7.1' }

function formatDuration(seconds: number, t: Translate): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.round((seconds % 3600) / 60)
  return hours > 0 ? t('matchDurationHours', { hours, minutes }) : t('matchDurationMinutes', { minutes })
}

function folderOf(path: string): string {
  const trimmed = path.replace(/^\/+/u, '')
  const index = trimmed.lastIndexOf('/')
  return index > 0 ? `/${trimmed.slice(0, index)}` : '/'
}

function parentFolder(path: string): string | null {
  const parts = path.split('/').filter(Boolean)
  return parts.length > 1 ? (parts[parts.length - 2] ?? null) : null
}

function sameTitle(a: string, b: string): boolean {
  const normal = (value: string) =>
    value
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  return normal(a).includes(normal(b)) && normal(b).length > 0
}
