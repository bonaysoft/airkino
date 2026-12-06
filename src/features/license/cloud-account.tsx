import type { InstanceClaim } from '@shared/types/platform'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { adminButtonLightClass } from '@/components/admin/admin-ui'
import { ApiError, startLicenseClaim, syncLicense } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** How often the page syncs while a claim's code is shown, so the account appears once approved. */
const CLAIM_POLL_MS = 5_000

/** Refreshes everything the license, the account and its services feed. */
export function useLicenseRefresh() {
  const queryClient = useQueryClient()
  return useCallback(async () => {
    await Promise.all(
      [queryKeys.edition, queryKeys.license, queryKeys.downloaders].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    )
  }, [queryClient])
}

/** Syncs the license and cloud account from the cloud and refreshes dependent queries. */
export function useLicenseSync() {
  const { t } = useTranslation()
  const refresh = useLicenseRefresh()
  return useMutation({
    mutationFn: syncLicense,
    onSuccess: async () => {
      await refresh()
      toast.success(t('licenseSynced'))
    },
    onError: () => toast.error(t('licenseSyncFailed')),
  })
}

/** Starts a cloud-account claim and resets once an account is connected. */
export function useCloudClaim(connected: boolean) {
  const { t } = useTranslation()
  const refresh = useLicenseRefresh()
  const [claim, setClaim] = useState<InstanceClaim | null>(null)
  const start = useMutation({
    mutationFn: startLicenseClaim,
    onSuccess: setClaim,
    onError: async (failure) => {
      if (failure instanceof ApiError && failure.problemType === 'instance-claimed') {
        await refresh()
        toast.info(t('cloudAccountAlready'))
        return
      }
      toast.error(t('cloudAccountConnectFailed'))
    },
  })

  // Once connected, the code is spent: a later release starts a new claim.
  useEffect(() => {
    if (connected) setClaim(null)
  }, [connected])

  return { claim, clearClaim: () => setClaim(null), start }
}

/** The code to approve in the cloud, while the page syncs until the account appears or the code expires. */
export function PendingClaim({ claim, onRestart }: { claim: InstanceClaim; onRestart: () => void }) {
  const { t } = useTranslation()
  const refresh = useLicenseRefresh()
  const [expired, setExpired] = useState(() => Date.parse(claim.expiresAt) <= Date.now())
  useEffect(() => {
    const left = Date.parse(claim.expiresAt) - Date.now()
    const timer = setTimeout(() => setExpired(true), Math.max(0, left))
    return () => clearTimeout(timer)
  }, [claim.expiresAt])
  const polled = useQuery({
    queryKey: queryKeys.licenseClaim(claim.userCode),
    queryFn: syncLicense,
    enabled: !expired,
    refetchInterval: CLAIM_POLL_MS,
    refetchIntervalInBackground: true,
  })
  const connected = polled.data?.account?.name
  useEffect(() => {
    if (!connected) return
    toast.success(t('cloudAccountConnected', { name: connected }))
    void refresh()
  }, [connected, refresh, t])

  if (expired) {
    return (
      <div className="mx-[18px] mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-glass p-3.5">
        <p className="flex-1 text-[13px] text-ink-2">{t('cloudAccountExpired')}</p>
        <button type="button" className={adminButtonLightClass} onClick={onRestart}>
          {t('cloudAccountConnect')}
        </button>
      </div>
    )
  }
  return (
    <div className="mx-[18px] mt-3 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl bg-glass p-3.5">
      <output
        aria-label={t('cloudAccountCodeLead')}
        className="font-bold font-mono text-[22px] text-ink tracking-[0.14em]"
      >
        {claim.userCode}
      </output>
      <div className="min-w-[200px] flex-1">
        <p className="text-[13px] text-ink-2">{t('cloudAccountCodeLead')}</p>
        <p className="mt-0.5 text-[12px] text-ink-3">
          {t('cloudAccountCodeValid', { time: dayjs(claim.expiresAt).format('HH:mm') })}
        </p>
      </div>
      <a href={claim.verificationUriComplete} target="_blank" rel="noreferrer" className={adminButtonLightClass}>
        {t('cloudAccountApprove')}
      </a>
    </div>
  )
}
