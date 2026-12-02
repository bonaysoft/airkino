import { buildTmdbMediaKey } from '@shared/media-key'
import type { MediaDetails } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { addMyNeverGet, listMyNeverGet, removeMyNeverGet } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/**
 * "Never get" in a film or series page's More menu: the member's own list, which their imports
 * respect. A title already in the library can be added too; it only stops later requests.
 */
export function NeverGetMenuItem({ media }: { media: Pick<MediaDetails, 'kind' | 'id' | 'title'> }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const mediaKey = buildTmdbMediaKey(media.kind, media.id)
  // The menu mounts this only while open, so the list is read on demand.
  const list = useQuery({ queryKey: queryKeys.myNeverGet, queryFn: listMyNeverGet })
  const listed = list.data?.some((entry) => entry.mediaKey === mediaKey) ?? false
  const toggle = useMutation({
    mutationFn: async () => {
      if (listed) await removeMyNeverGet(mediaKey)
      else await addMyNeverGet({ mediaKey, title: media.title })
    },
    onSuccess: async () => {
      toast.success(t(listed ? 'neverGetRemoved' : 'neverGetAdded'))
      await queryClient.invalidateQueries({ queryKey: queryKeys.myNeverGet })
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
        t('neverGetRemove')
      ) : (
        <span className="grid">
          {t('neverGetAdd')}
          <small className="text-[12px] text-ink-3">{t('neverGetAddHint')}</small>
        </span>
      )}
    </DropdownMenuItem>
  )
}
