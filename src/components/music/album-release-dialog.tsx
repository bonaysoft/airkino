import { useMemo } from 'react'
import { ReleaseSearchRunDialog } from '@/components/release-search-run-dialog'
import { useMusicAlbumPage } from '@/hooks/use-resource-queries'
import { getMusicReleaseSearchContext } from '@/lib/release-search-context'

/**
 * Choose a release for one album, from an artist's discography: the indexer search and its results
 * in a dialog, as the album's release page shows them. A download from it fulfils the album's
 * approved request, when there is one.
 */
export function AlbumReleaseDialog({
  albumKey,
  requestId,
  onClose,
}: {
  albumKey: string
  requestId?: string
  onClose: () => void
}) {
  const { album } = useMusicAlbumPage(albumKey)
  const context = useMemo(() => (album ? getMusicReleaseSearchContext(album) : null), [album])
  if (!context) return null
  return <ReleaseSearchRunDialog context={context} requestId={requestId} onClose={onClose} />
}
