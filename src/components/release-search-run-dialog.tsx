import { ReleaseSearchDialog } from '@/components/release-search-dialog'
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
      requestId={requestId}
      onClose={onClose}
    />
  )
}
