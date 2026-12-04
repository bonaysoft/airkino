import type {
  MusicAvailabilityReason,
  MusicCollectionSummary,
  MusicLibraryTrack,
  MusicSubscriptionSummary,
  RequestStage,
} from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Disc3, Download, ListMusic, LoaderCircle, RadioTower, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useOutletContext, useParams } from 'react-router'
import { toast } from 'sonner'
import type { AppOutletContext } from '@/components/app-shell/types'
import { songPath } from '@/components/music/music-format'
import { useRequestComposer } from '@/components/requests/request-composer'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { findMusicConnectorUiModule } from '@/features/music-connectors/registry'
import {
  ApiError,
  disableMusicCollectionSubscription,
  enableMusicCollectionSubscription,
  getMusicCollection,
  listConnectors,
  removeMusicCollection,
} from '@/lib/api'
import { startLocalDownload } from '@/lib/local-download'
import { queryKeys } from '@/lib/query-keys'

const _collectionSkeletonKeys = Array.from({ length: 10 }, (_, index) => `music-collection-skeleton-${index + 1}`)

export function MusicCollectionDetailPage() {
  const { i18n, t } = useTranslation()
  const { collectionId = '' } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { setTopbarOverride } = useOutletContext<AppOutletContext>()
  const queryClient = useQueryClient()
  const connectors = useQuery({
    queryKey: queryKeys.connectors.root,
    queryFn: async () => (await listConnectors()).items,
  })
  const collection = useQuery({
    queryKey: queryKeys.music.collection(collectionId),
    queryFn: async () => await getMusicCollection(collectionId),
    enabled: Boolean(collectionId),
  })
  const remove = useMutation({
    mutationFn: () => removeMusicCollection(collectionId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['music', 'library'] })
      navigate(`/library/music/${collection.data?.kind === 'album' ? 'albums' : 'playlists'}`)
      toast.success(t('collectionRemoved'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('collectionRemoveFailed')),
  })
  const enableSubscription = useMutation({
    mutationFn: () => enableMusicCollectionSubscription(collectionId),
    onSuccess: async (item) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.music.collection(collectionId) })
      toast.success(
        t('musicSubscriptionEnabled', { count: item.requested }),
        item.unmatched > 0 ? { description: t('musicSubscriptionUnmatched', { count: item.unmatched }) } : undefined,
      )
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('musicSubscriptionEnableFailed')),
  })
  const disableSubscription = useMutation({
    mutationFn: () => disableMusicCollectionSubscription(collectionId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.music.collection(collectionId) })
      toast.success(t('musicSubscriptionDisabled'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('musicSubscriptionDisableFailed')),
  })

  useEffect(() => {
    if (!collection.data) return

    const item = collection.data
    const title = item.kind === 'favorites' ? t('favoriteSongs') : item.title
    setTopbarOverride({
      pathname: location.pathname,
      title,
      subtitle: `${item.kind === 'album' ? t('album') : t('playlist')} / ${item.ownerName ?? t('unknownArtist')}`,
    })

    return () => setTopbarOverride(null)
  }, [collection.data, location.pathname, setTopbarOverride, t])

  if (collection.isLoading) return <CollectionDetailSkeleton />
  if (!collection.data) {
    return <main className="p-8 text-center text-muted-foreground">{t('musicCollectionNotFound')}</main>
  }

  const item = collection.data
  const title = item.kind === 'favorites' ? t('favoriteSongs') : item.title
  const downloadableProviders = new Set(
    connectors.data
      ?.filter(
        (connector) =>
          connector.enabled &&
          connector.status === 'connected' &&
          connector.capabilities.includes('music.tracks.download'),
      )
      .map((connector) => connector.kind),
  )
  const canSubscribe = item.kind === 'playlist' && downloadableProviders.has(item.provider)

  return (
    <main className="mx-auto w-full min-w-0 max-w-[1520px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
      <MusicCollectionHero
        item={item}
        title={title}
        language={i18n.language}
        subscription={item.subscription}
        canSubscribe={canSubscribe}
        subscriptionPending={enableSubscription.isPending || disableSubscription.isPending}
        onSubscriptionChange={(enabled) => (enabled ? enableSubscription.mutate() : disableSubscription.mutate())}
        removing={remove.isPending}
        onRemove={() => remove.mutate()}
      />

      <section className="mt-7">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <h2 className="font-semibold text-xl sm:text-2xl">{t('trackList')}</h2>
            <p className="mt-1 text-muted-foreground text-sm">{t('trackCount', { count: item.tracks.length })}</p>
          </div>
        </div>
        <div className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
          {item.tracks.map((track) => (
            <div
              key={track.id}
              className="grid min-h-16 grid-cols-[2rem_minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-3 sm:px-4"
            >
              <span className="text-right text-muted-foreground text-sm tabular-nums">{track.position}</span>
              <div className="min-w-0">
                <div className="truncate font-medium text-sm">
                  <SongTitle
                    title={track.title}
                    to={track.musicbrainz.status === 'matched' ? songPath(track.musicbrainz.recordingKey) : null}
                  />
                </div>
                <div className="flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
                  <span className="truncate">{track.artists.join(', ') || t('unknownArtist')}</span>
                  {track.musicbrainz.status !== 'matched' ? (
                    <span
                      className={track.musicbrainz.status === 'not_found' ? 'shrink-0 text-destructive' : 'shrink-0'}
                    >
                      {track.musicbrainz.status === 'not_found'
                        ? t('musicNotOnMusicBrainz')
                        : t('musicMatchingMusicBrainz')}
                    </span>
                  ) : track.downloadStatus === 'unavailable' && downloadableProviders.has(track.provider) ? (
                    <span className="shrink-0 text-destructive">
                      {track.downloadReason
                        ? t(musicAvailabilityReasonKeys[track.downloadReason])
                        : t('musicTrackUnavailable')}
                    </span>
                  ) : null}
                </div>
              </div>
              <span className="hidden text-muted-foreground text-xs tabular-nums sm:block">
                {formatDuration(track.durationMs)}
              </span>
              <div className="flex items-center gap-2">
                <MusicTrackRequest
                  track={track}
                  onRequested={() =>
                    queryClient.invalidateQueries({ queryKey: queryKeys.music.collection(collectionId) })
                  }
                />
                <MusicTrackLocalDownload track={track} supported={downloadableProviders.has(track.provider)} />
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  )
}

function MusicCollectionHero({
  item,
  title,
  language,
  subscription,
  canSubscribe,
  subscriptionPending,
  onSubscriptionChange,
  removing,
  onRemove,
}: {
  item: MusicCollectionSummary
  title: string
  language: string
  subscription: MusicSubscriptionSummary | null
  canSubscribe: boolean
  subscriptionPending: boolean
  onSubscriptionChange: (enabled: boolean) => void
  removing: boolean
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const collectionType = item.kind === 'album' ? t('album') : t('playlist')
  const connectorUi = findMusicConnectorUiModule(item.provider)
  const provider = connectorUi ? t(connectorUi.titleKey) : item.provider === 'musicbrainz' ? 'MusicBrainz' : 'Airkino'
  const owner = item.ownerName ?? t('unknownArtist')

  return (
    <section className="overflow-hidden rounded-[28px] bg-ground-raise text-ink shadow-[0_30px_90px_color-mix(in_srgb,var(--shadow)_28%,transparent)] sm:rounded-[34px]">
      <div className="relative">
        {item.coverUrl ? (
          <img
            src={item.coverUrl}
            alt=""
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-22 blur-2xl"
          />
        ) : null}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--ground-raise)_72%,transparent)_0%,var(--ground-raise)_82%)] lg:bg-[linear-gradient(90deg,var(--ground-raise)_0%,color-mix(in_srgb,var(--ground-raise)_94%,transparent)_34%,color-mix(in_srgb,var(--ground-raise)_74%,transparent)_72%,var(--ground-raise)_100%)]" />

        <div className="relative grid gap-5 p-4 sm:p-5 lg:min-h-[440px] lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-8 lg:p-8">
          <div className="grid grid-cols-[116px_minmax(0,1fr)] gap-4 sm:grid-cols-[156px_minmax(0,1fr)] lg:block">
            <CollectionCover item={item} className="aspect-square w-full lg:rounded-[30px]" />

            <div className="min-w-0 lg:hidden">
              <div className="flex items-start justify-between gap-2">
                <CollectionTypeBadge kind={item.kind} label={collectionType} />
                <div className="flex items-center gap-2">
                  {canSubscribe ? (
                    <MusicSubscriptionSwitch
                      checked={subscription?.enabled ?? false}
                      pending={subscriptionPending}
                      onCheckedChange={onSubscriptionChange}
                      compact
                    />
                  ) : null}
                  <RemoveCollectionButton removing={removing} onRemove={onRemove} />
                </div>
              </div>
              <h1 className="mt-4 text-balance font-semibold text-2xl leading-tight sm:text-4xl sm:leading-[0.98]">
                {title}
              </h1>
              <p className="mt-3 line-clamp-2 text-sm text-ink/68">{owner}</p>
            </div>
          </div>

          <div className="min-w-0 lg:pt-2">
            <div className="mb-8 hidden items-center justify-between gap-6 lg:flex">
              <CollectionTypeBadge kind={item.kind} label={collectionType} />
              <div className="flex items-center gap-3">
                {canSubscribe ? (
                  <MusicSubscriptionSwitch
                    checked={subscription?.enabled ?? false}
                    pending={subscriptionPending}
                    onCheckedChange={onSubscriptionChange}
                  />
                ) : null}
                <RemoveCollectionButton removing={removing} onRemove={onRemove} />
              </div>
            </div>

            <div className="hidden lg:block">
              <h1 className="max-w-4xl text-balance font-semibold text-4xl leading-none sm:text-5xl lg:text-6xl">
                {title}
              </h1>
              <p className="mt-4 max-w-3xl text-lg text-ink/70">{owner}</p>
            </div>

            {item.description ? (
              <p className="mt-5 line-clamp-6 max-w-4xl text-ink/78 leading-7 sm:text-lg sm:leading-8 lg:mt-6 lg:line-clamp-7">
                {item.description}
              </p>
            ) : null}

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <CollectionFact icon={<ListMusic />} label={t('tracks')} value={String(item.trackCount)} />
              <CollectionFact icon={<Disc3 />} label={t('source')} value={provider} />
              <CollectionFact
                icon={<CalendarDays />}
                label={t('lastSynced')}
                value={item.lastSyncedAt ? formatCollectionDate(item.lastSyncedAt, language) : t('neverSynced')}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function CollectionTypeBadge({ kind, label }: { kind: MusicCollectionSummary['kind']; label: string }) {
  return (
    <Badge variant="secondary" className="gap-2 bg-ink/12 text-ink/82 backdrop-blur">
      {kind === 'album' ? <Disc3 className="size-3.5" /> : <ListMusic className="size-3.5" />}
      {label}
    </Badge>
  )
}

function MusicSubscriptionSwitch({
  checked,
  pending,
  compact = false,
  onCheckedChange,
}: {
  checked: boolean
  pending: boolean
  compact?: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const { t } = useTranslation()
  const switchId = useId()
  return (
    <label
      htmlFor={switchId}
      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-ink/12 px-3 text-sm text-ink/88 ring-1 ring-ink/10 backdrop-blur"
    >
      <RadioTower className="size-4" />
      {compact ? <span className="sr-only">{t('automaticRequest')}</span> : <span>{t('automaticRequest')}</span>}
      <Switch id={switchId} checked={checked} disabled={pending} onCheckedChange={onCheckedChange} />
    </label>
  )
}

function RemoveCollectionButton({ removing, onRemove }: { removing: boolean; onRemove: () => void }) {
  const { t } = useTranslation()

  return (
    <Button
      type="button"
      variant="outline"
      size="icon-lg"
      className="size-11 shrink-0 rounded-xl border-ink/18 bg-ink/12 text-ink shadow-lg backdrop-blur hover:bg-destructive hover:text-destructive-foreground"
      onClick={onRemove}
      disabled={removing}
      aria-label={t('removeFromLibrary')}
      title={t('removeFromLibrary')}
    >
      {removing ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
    </Button>
  )
}

function CollectionFact({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-ink/10 p-4 ring-1 ring-ink/10 backdrop-blur">
      <div className="flex items-center gap-2 text-ink/58 text-xs">
        <span className="[&_svg]:size-4">{icon}</span>
        {label}
      </div>
      <div className="mt-2 truncate font-medium text-sm text-ink/88" title={value}>
        {value}
      </div>
    </div>
  )
}

/** A matched song is got by a request for its MusicBrainz recording; a requested one shows where it stands. */
function MusicTrackRequest({ track, onRequested }: { track: MusicLibraryTrack; onRequested: () => unknown }) {
  const { t } = useTranslation()
  const { requestItem, pending } = useRequestComposer()
  const recordingKey = track.musicbrainz.status === 'matched' ? track.musicbrainz.recordingKey : null
  if (!recordingKey) return null
  if (track.request) {
    return (
      <Badge
        variant={track.request.stage === 'failed' || track.request.stage === 'rejected' ? 'destructive' : 'secondary'}
      >
        {t(requestStageKeys[track.request.stage])}
      </Badge>
    )
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        requestItem({ mediaKey: recordingKey, kind: 'music', title: track.title }, { onSuccess: onRequested })
      }
    >
      {t('titleGet')}
    </Button>
  )
}

/** Downloads the song to this device; it does not put it in the library. */
function MusicTrackLocalDownload({ track, supported }: { track: MusicLibraryTrack; supported: boolean }) {
  const { t } = useTranslation()
  const [submitting, setSubmitting] = useState(false)
  const available = supported && track.musicbrainz.status === 'matched' && track.downloadStatus !== 'unavailable'
  const label = available ? t('downloadToLocal') : t('musicDownloadUnavailable')

  async function handleLocalDownload() {
    setSubmitting(true)
    try {
      await startLocalDownload(`music-track:${track.mediaKey}`)
    } catch (error) {
      // No technical detail for members: only that the administrator has not set the service up.
      if (error instanceof ApiError && error.problemType === 'music-source-not-configured') {
        toast.error(t('musicSourceNotConfigured'))
        return
      }
      toast.error(error instanceof Error ? error.message : t('downloadSubmitFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      disabled={!available || submitting}
      title={label}
      aria-label={label}
      onClick={() => void handleLocalDownload()}
    >
      {submitting ? <LoaderCircle className="animate-spin" /> : <Download />}
    </Button>
  )
}

function CollectionCover({ item, className }: { item: MusicCollectionSummary; className: string }) {
  return item.coverUrl ? (
    <img
      src={item.coverUrl}
      alt=""
      className={`${className} rounded-xl object-cover shadow-lg ring-1 ring-foreground/10`}
    />
  ) : (
    <div
      className={`${className} flex items-center justify-center rounded-xl bg-muted text-muted-foreground ring-1 ring-foreground/10`}
    >
      {item.kind === 'album' ? <Disc3 className="size-10" /> : <ListMusic className="size-10" />}
    </div>
  )
}

function CollectionDetailSkeleton() {
  return (
    <main className="mx-auto max-w-[1400px] p-6">
      <Skeleton className="h-52 rounded-xl" />
      <Skeleton className="mt-6 h-80 rounded-xl" />
    </main>
  )
}

function formatDuration(durationMs: number | null) {
  if (!durationMs) return '--:--'
  const totalSeconds = Math.round(durationMs / 1000)
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`
}

const requestStageKeys = {
  pending: 'requestLinePending',
  searching: 'requestLineSearching',
  waiting: 'requestLineWaiting',
  downloading: 'requestLineArriving',
  completed: 'musicInLibrary',
  failed: 'requestLineFailed',
  rejected: 'requestLineRejected',
} as const satisfies Record<RequestStage, string>

const musicAvailabilityReasonKeys = {
  membership_required: 'musicAvailabilityReason_membership_required',
  purchase_required: 'musicAvailabilityReason_purchase_required',
  trial_only: 'musicAvailabilityReason_trial_only',
  region_restricted: 'musicAvailabilityReason_region_restricted',
  removed_or_unlicensed: 'musicAvailabilityReason_removed_or_unlicensed',
  authentication_required: 'musicAvailabilityReason_authentication_required',
  risk_control: 'musicAvailabilityReason_risk_control',
  rate_limited: 'musicAvailabilityReason_rate_limited',
  provider_unavailable: 'musicAvailabilityReason_provider_unavailable',
  provider_error: 'musicAvailabilityReason_provider_error',
  malformed_response: 'musicAvailabilityReason_malformed_response',
} as const satisfies Record<MusicAvailabilityReason, string>

function formatCollectionDate(value: string, language: string) {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(value))
}

/** A synced song's title, opening its song page once it is matched to MusicBrainz. */
function SongTitle({ title, to }: { title: string; to: string | null }) {
  return to ? (
    <Link to={to} className="hover:underline">
      {title}
    </Link>
  ) : (
    title
  )
}
