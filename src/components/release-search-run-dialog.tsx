import { useNavigate } from 'react-router'
import { ReleaseSearchDialog } from '@/components/release-search-dialog'
import { useFulfilmentRules } from '@/hooks/use-fulfilment-rules'
import { useReleaseSearch } from '@/hooks/use-release-search'
import type { ReleaseSearchContext } from '@/lib/release-search-context'

export function ReleaseSearchRunDialog({
  context,
  requestId,
  onClose,
}: {
  context: ReleaseSearchContext
  requestId?: string
  onClose: () => void
}) {
  const navigate = useNavigate()
  const rules = useFulfilmentRules()
  const search = useReleaseSearch(context)
  return (
    <ReleaseSearchDialog
      media={context.media}
      query={context.displayQuery}
      items={search.items}
      loading={search.loading}
      error={search.error}
      progress={search.progress}
      canSearchMore={search.canSearchMore}
      onSearch={search.search}
      onSearchMore={search.searchMore}
      onConfigureIndexers={() => {
        onClose()
        navigate('/admin/indexers')
      }}
      onConfigureRules={() => {
        onClose()
        navigate('/admin/indexers?tab=rules')
      }}
      rules={rules.data ?? null}
      rulesLoading={rules.isPending}
      rulesFailed={rules.isError}
      target={context.fulfilmentTarget}
      requestId={requestId}
      onClose={onClose}
    />
  )
}
