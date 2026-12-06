import { useEffect, useMemo } from 'react'
import { useLocation } from 'react-router'
import { ReleaseSearchDialog } from '@/components/release-search-dialog'
import { useReleaseSearchTasks } from '@/contexts/release-search-tasks'
import { useMusicAlbumPage } from '@/hooks/use-resource-queries'
import { getMusicReleaseSearchContext, type ReleaseSearchTaskRequest } from '@/lib/release-search-context'
import { albumPath } from './music-format'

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
  const location = useLocation()
  const { album } = useMusicAlbumPage(albumKey)
  const { tasks, startTask, markTaskRead } = useReleaseSearchTasks()
  const request = useMemo<ReleaseSearchTaskRequest | null>(
    () =>
      album
        ? {
            ...getMusicReleaseSearchContext(album),
            resultPath: `${albumPath(albumKey)}/releases`,
            originPath: `${location.pathname}${location.search}`,
          }
        : null,
    [album, albumKey, location.pathname, location.search],
  )
  const task = request ? tasks.find((item) => item.id === request.fingerprint) : undefined

  useEffect(() => {
    if (request && !task) startTask(request, { announce: false })
  }, [request, startTask, task])

  useEffect(() => {
    if (task && task.status !== 'searching' && task.unread) markTaskRead(task.id)
  }, [markTaskRead, task])

  if (!request) return null
  return (
    <ReleaseSearchDialog
      media={request.media}
      query={request.displayQuery}
      items={task?.items ?? []}
      loading={!task || task.status === 'searching'}
      error={task?.error ?? null}
      progress={task?.progress ?? null}
      canSearchMore={task?.canSearchMore}
      onSearch={() => startTask(request)}
      onSearchMore={() => startTask(request, { exhaustive: true })}
      requestId={requestId}
      onClose={onClose}
    />
  )
}
