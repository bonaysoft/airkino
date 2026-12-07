import { type EditionLimit, PRO_REQUIRED_PROBLEM, type ProFeature, type ProRequirement } from '@shared/editions'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { AdminGlyph } from '@/components/admin/admin-glyphs'
import { adminButtonClass, adminButtonLightClass } from '@/components/admin/admin-ui'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ApiError, getEdition } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export function useEdition() {
  return useQuery({ queryKey: queryKeys.edition, queryFn: getEdition })
}

export function proRequirementOf(error: unknown): ProRequirement | null {
  if (!(error instanceof ApiError) || error.status !== 403 || error.problemType !== PRO_REQUIRED_PROBLEM) return null
  const { limit, feature } = error.problem ?? {}
  if (typeof limit === 'string') return { kind: 'limit', limit: limit as EditionLimit }
  if (typeof feature === 'string') return { kind: 'feature', feature: feature as ProFeature }
  return null
}

export function useProGate() {
  const edition = useEdition()
  const [requirement, setRequirement] = useState<ProRequirement | null>(null)
  const data = edition.data

  const allowsMore = useCallback(
    (limit: EditionLimit) => {
      const item = data?.usage.find((entry) => entry.limit === limit)
      if (item && item.max !== null && item.used >= item.max) {
        setRequirement({ kind: 'limit', limit })
        return false
      }
      return true
    },
    [data],
  )

  const allowsFeature = useCallback(
    (feature: ProFeature) => {
      if (data?.edition === 'community') {
        setRequirement({ kind: 'feature', feature })
        return false
      }
      return true
    },
    [data],
  )

  const explains = useCallback(
    (error: unknown) => {
      const found = proRequirementOf(error)
      if (found) {
        setRequirement(found)
        void edition.refetch()
      }
      return found !== null
    },
    [edition],
  )

  const dialog = <ProRequiredDialog requirement={requirement} onClose={() => setRequirement(null)} />
  return { edition: data, allowsMore, allowsFeature, explains, explain: setRequirement, dialog }
}

export type ProGate = ReturnType<typeof useProGate>

function requirementKey(requirement: ProRequirement): string {
  return requirement.kind === 'limit' ? `proLimit_${requirement.limit}` : `proFeature_${requirement.feature}`
}

export function ProRequiredDialog({
  requirement,
  onClose,
}: {
  requirement: ProRequirement | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const key = requirement ? requirementKey(requirement) : null
  return (
    <Dialog open={requirement !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="gap-0 p-0 sm:max-w-[460px]" showCloseButton={false}>
        <div className="flex flex-col gap-2.5 px-6 pt-6 pb-1">
          <span className="grid size-11 place-items-center rounded-xl bg-glass-hover">
            <AdminGlyph name="key" className="size-[22px]" />
          </span>
          <DialogTitle className="mt-1.5 font-bold text-[18px] text-ink">{key ? t(`${key}Title`) : null}</DialogTitle>
          <DialogDescription className="text-[14px] text-ink-2 leading-[1.65]">
            {key ? t(`${key}Body`) : null}
          </DialogDescription>
        </div>
        <footer className="flex justify-end gap-2 px-6 pt-4 pb-6">
          <button type="button" className={adminButtonClass} onClick={onClose}>
            {t('cancel')}
          </button>
          <Link to="/admin/site" className={adminButtonLightClass} onClick={onClose}>
            {t('proLearnMore')}
          </Link>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
