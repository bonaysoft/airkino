import { buildTmdbMediaKey } from '@shared/media-key'
import type { MediaDetails } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { addMyNeverGet, addNeverGet, listMyNeverGet, listNeverGet, removeMyNeverGet, removeNeverGet } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** Which list the item writes: the instance's (admins) or the member's own. */
const LISTS = {
  instance: {
    queryKey: queryKeys.neverGet,
    list: listNeverGet,
    add: addNeverGet,
    remove: removeNeverGet,
    labels: {
      add: 'neverGetAddAll',
      hint: 'neverGetAddAllHint',
      remove: 'neverGetRemoveAll',
      added: 'neverGetAddedAll',
      removed: 'neverGetRemovedAll',
    },
  },
  member: {
    queryKey: queryKeys.myNeverGet,
    list: listMyNeverGet,
    add: addMyNeverGet,
    remove: removeMyNeverGet,
    labels: {
      add: 'neverGetAdd',
      hint: 'neverGetAddHint',
      remove: 'neverGetRemove',
      added: 'neverGetAdded',
      removed: 'neverGetRemoved',
    },
  },
} as const

/**
 * "Never get" in a film or series page's More menu. An admin writes the instance's list, which
 * every member's imports and the automatic fetching respect; a member writes their own list, which
 * only their imports respect. A title already in the library can be added too; it only stops later
 * requests.
 */
export function NeverGetMenuItem({
  media,
  scope,
}: {
  media: Pick<MediaDetails, 'kind' | 'id' | 'title'>
  scope: keyof typeof LISTS
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const target = LISTS[scope]
  const mediaKey = buildTmdbMediaKey(media.kind, media.id)
  // The menu mounts this only while open, so the list is read on demand.
  const list = useQuery({ queryKey: target.queryKey, queryFn: target.list })
  const listed = list.data?.some((entry) => entry.mediaKey === mediaKey) ?? false
  const toggle = useMutation({
    mutationFn: async () => {
      if (listed) await target.remove(mediaKey)
      else await target.add({ mediaKey, title: media.title })
    },
    onSuccess: async () => {
      toast.success(t(listed ? target.labels.removed : target.labels.added))
      await queryClient.invalidateQueries({ queryKey: target.queryKey })
    },
    onError: () => toast.error(t('neverGetFailed')),
  })

  return (
    <DropdownMenuItem
      className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px]"
      disabled={!list.isSuccess || toggle.isPending}
      onClick={() => toggle.mutate()}
    >
      {listed ? <Undo2 strokeWidth={1.8} /> : <Ban strokeWidth={1.8} />}
      {listed ? (
        t(target.labels.remove)
      ) : (
        <span className="grid">
          {t(target.labels.add)}
          <small className="text-[12px] text-ink-3">{t(target.labels.hint)}</small>
        </span>
      )}
    </DropdownMenuItem>
  )
}
