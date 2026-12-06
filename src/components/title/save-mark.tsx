import type { MediaSearchItem } from '@shared/types/metadata'
import { Bookmark, BookmarkCheck, CircleCheck, CircleCheckBig, X } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type MediaStatus, useLibrary } from '@/contexts/library'

/** The save mark's three states as the person reads them: unsaved, want to watch, watched. */
export function saveMarkLabel(status: MediaStatus, t: (key: string) => string): string {
  if (status === 'watched') return t('saveMarkWatched')
  if (status === 'saved') return t('saveMarkWant')
  return t('saveMarkNone')
}

export function SaveMarkIcon({ status, className }: { status: MediaStatus; className?: string }) {
  if (status === 'watched') return <CircleCheckBig className={className} strokeWidth={1.8} aria-hidden="true" />
  if (status === 'saved') return <BookmarkCheck className={className} strokeWidth={1.8} aria-hidden="true" />
  return <Bookmark className={className} strokeWidth={1.8} aria-hidden="true" />
}

/**
 * The save mark menu (DESIGN.md, Poster and Play row): Want to watch / Watched, and Remove once
 * saved. It sets the same library state as everywhere else, where watched implies saved.
 */
export function SaveMarkMenu({
  media,
  trigger,
  align = 'start',
}: {
  media: MediaSearchItem
  trigger: (status: MediaStatus) => ReactElement
  align?: 'start' | 'end'
}) {
  const { t } = useTranslation()
  const { getMediaStatus, setMediaStatus } = useLibrary()
  const status = getMediaStatus(media)

  async function choose(next: MediaStatus) {
    try {
      await setMediaStatus(media, next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaStatusToggleFailed'))
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger(status)} />
      <DropdownMenuContent align={align} sideOffset={8} className="w-48 rounded-xl p-1.5">
        <DropdownMenuRadioGroup value={status} onValueChange={(value) => void choose(value as MediaStatus)}>
          <DropdownMenuRadioItem closeOnClick value="saved" className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px]">
            <Bookmark strokeWidth={1.8} />
            {t('saveMarkWant')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnClick value="watched" className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px]">
            <CircleCheck strokeWidth={1.8} />
            {t('saveMarkWatched')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {status !== 'none' ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => void choose('none')}
              className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px] text-ink-3"
            >
              <X strokeWidth={1.8} />
              {t('saveMarkRemove')}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
