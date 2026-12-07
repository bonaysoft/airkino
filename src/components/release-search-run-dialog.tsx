import { ReleaseSearchDialog } from '@/components/release-search-dialog'
import { useReleaseSearch } from '@/hooks/use-release-search'
import type { ReleaseSearchContext } from '@/lib/release-search-context'

/**
 * A release search in a dialog: it starts when the dialog opens, shows its progress and results
 * in place, and ends when the dialog closes.
 */
export function ReleaseSearchRunDialog({
  context,
  requestId,
  onClose,
}: {
  context: ReleaseSearchContext
  /** The approved request a download from this search fulfils. */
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
