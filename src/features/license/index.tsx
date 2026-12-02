import type { DownloaderSummary, InstanceLicense } from '@shared/types'
import { HOSTED_DOWNLOAD_ENTITLEMENT } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { BadgeCheck, LoaderCircle, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { getLicense, syncLicense } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

dayjs.extend(relativeTime)

/**
 * The instance's license from Charter: edition, entitlements and last sync,
 * with a refresh. Nothing is shown when Charter is not configured.
 */
export function LicenseSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const license = useQuery({ queryKey: queryKeys.license, queryFn: getLicense })
  const sync = useMutation({
    mutationFn: syncLicense,
    onSuccess: async (next) => {
      queryClient.setQueryData<InstanceLicense>(queryKeys.license, next)
      await queryClient.invalidateQueries({ queryKey: queryKeys.downloaders })
      toast.success(t('licenseSynced'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('licenseSyncFailed')),
  })

  if (!license.data?.configured) return null
  const { license: granted, syncedAt } = license.data

  return (
    <Card aria-label={t('license')}>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <BadgeCheck />
          </div>
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              {t('license')}
              <Badge variant={granted ? 'outline' : 'secondary'}>{granted ? granted.edition : t('licenseNone')}</Badge>
            </CardTitle>
            <CardDescription>
              {syncedAt ? t('licenseSyncedAt', { time: dayjs(syncedAt).fromNow() }) : t('licenseNeverSynced')}
            </CardDescription>
          </div>
        </div>
        <CardAction>
          <Button type="button" variant="outline" size="sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
            {sync.isPending ? (
              <LoaderCircle data-icon="inline-start" className="animate-spin" />
            ) : (
              <RefreshCw data-icon="inline-start" />
            )}
            {t('licenseRefresh')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
        {granted && granted.entitlements.length > 0 ? (
          granted.entitlements.map((entitlement) => (
            <Badge key={entitlement} variant="secondary">
              {entitlement === HOSTED_DOWNLOAD_ENTITLEMENT ? t('hostedDownload') : entitlement}
            </Badge>
          ))
        ) : (
          <span>{t('licenseNoEntitlements')}</span>
        )}
      </CardContent>
    </Card>
  )
}

/** The hosted downloader, read-only: the license creates, changes and removes it. */
export function HostedDownloaderDetails({ item, node }: { item: DownloaderSummary; node: ReactNode }) {
  const { t } = useTranslation()
  const attachment = item.attachment
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="rounded-lg border bg-muted/30 p-3 text-muted-foreground text-xs">
        {item.enabled ? t('hostedDownloadManaged') : t('hostedDownloadEnded')}
      </div>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{t('hostedDownloadAttachment')}</span>
        <Badge variant={attachment?.status === 'failed' ? 'destructive' : 'secondary'}>
          {attachment ? t(`hostedAttachment_${attachment.status}`) : t('hostedAttachment_none')}
        </Badge>
      </div>
      {node}
    </div>
  )
}
