import type { EditionSummary } from '@shared/editions'
import type { InstanceClaim } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AdminGlyph, GlyphTile } from '@/components/admin/admin-glyphs'
import { adminButtonClass, adminButtonLightClass } from '@/components/admin/admin-ui'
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

/**
 * The Charter account this instance belongs to (ADR 0011): connected, it names the account and
 * links to managing it; not connected, it starts a claim whose code the administrator approves on
 * Charter, and syncs until the account appears.
 */
export function CloudAccount({ summary }: { summary: EditionSummary }) {
  const { t } = useTranslation()
  const refresh = useLicenseRefresh()
  const [claim, setClaim] = useState<InstanceClaim | null>(null)
  const sync = useMutation({
    mutationFn: syncLicense,
    onSuccess: async () => {
      await refresh()
      toast.success(t('licenseSynced'))
    },
    onError: () => toast.error(t('licenseSyncFailed')),
  })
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

  const account = summary.account
  // Once connected, the code is spent: a later release starts a new claim.
  useEffect(() => {
    if (account) setClaim(null)
  }, [account])
  return (
    <section aria-labelledby="cloud-account-title" className="rounded-2xl border border-line bg-ground-raise p-[22px]">
      <div className="flex flex-wrap items-center gap-3.5">
        <GlyphTile name="cloud" />
        <div className="min-w-0 flex-1">
          <small className="block text-[12px] text-ink-3">{t('cloudAccount')}</small>
          <h2 id="cloud-account-title" className="font-semibold text-[17px] text-ink">
            {account ? account.name : t('cloudAccountNotConnected')}
          </h2>
        </div>
        {!summary.licensing ? null : account ? (
          <>
            <button type="button" className={adminButtonClass} disabled={sync.isPending} onClick={() => sync.mutate()}>
              <AdminGlyph name="refresh" />
              {t('licenseSyncNow')}
            </button>
            {summary.manageUrl ? (
              <a href={summary.manageUrl} target="_blank" rel="noreferrer" className={adminButtonClass}>
                {t('cloudAccountManage')}
              </a>
            ) : null}
          </>
        ) : claim ? null : (
          <button
            type="button"
            className={adminButtonLightClass}
            disabled={start.isPending}
            onClick={() => start.mutate()}
          >
            {t('cloudAccountConnect')}
          </button>
        )}
      </div>
      <p className="mt-2.5 max-w-[72ch] text-[13px] text-ink-3 leading-normal">
        {!summary.licensing ? t('licenseNoCharter') : account ? t('cloudAccountConnectedLead') : t('cloudAccountLead')}
      </p>
      {claim && !account ? <PendingClaim claim={claim} onRestart={() => setClaim(null)} /> : null}
    </section>
  )
}

/** The code to approve on Charter, while the page syncs until the account appears or the code expires. */
function PendingClaim({ claim, onRestart }: { claim: InstanceClaim; onRestart: () => void }) {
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
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[12px] bg-glass p-4">
        <p className="flex-1 text-[13px] text-ink-2">{t('cloudAccountExpired')}</p>
        <button type="button" className={adminButtonLightClass} onClick={onRestart}>
          {t('cloudAccountConnect')}
        </button>
      </div>
    )
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-[12px] bg-glass p-4">
      <output
        aria-label={t('cloudAccountCodeLead')}
        className="font-bold font-mono text-[26px] text-ink tracking-[0.12em]"
      >
        {claim.userCode}
      </output>
      <div className="min-w-[220px] flex-1">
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
