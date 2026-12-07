import { useMemo } from 'react'
import { ReleaseSearchRunDialog } from '@/components/release-search-run-dialog'
import { useMusicAlbumPage } from '@/hooks/use-resource-queries'
import { getMusicReleaseSearchContext } from '@/lib/release-search-context'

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
