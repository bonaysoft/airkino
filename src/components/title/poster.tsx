import type { MediaSearchItem } from '@shared/types'
import { Star } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { SaveMarkIcon, SaveMarkMenu, saveMarkLabel } from '@/components/title/save-mark'
import { cn } from '@/lib/utils'

/** Where a title's page lives. */
export function titlePath(item: Pick<MediaSearchItem, 'kind' | 'id'>): string {
  return item.kind === 'movie' ? `/movies/${item.id}` : `/series/${item.id}`
}

/**
 * A poster (DESIGN.md, Poster): 2:3 art with the TMDB rating flush bottom-right and the save
 * mark top-right, the title and a sub line below. No other controls.
 */
export function Poster({ item, sub, className }: { item: MediaSearchItem; sub?: string; className?: string }) {
  const { t } = useTranslation()
  return (
    <div className={cn('group/poster relative w-[168px] flex-none snap-start', className)}>
      <Link to={titlePath(item)} state={{ media: item }} className="block focus-visible:outline-none">
        <div
          data-theme="dark"
          className="relative aspect-[2/3] overflow-hidden rounded-[10px] bg-ground-raise shadow-[0_12px_28px_color-mix(in_srgb,var(--shadow)_45%,transparent)] transition-transform duration-300 ease-out-quint group-hover/poster:-translate-y-1 group-focus-within/poster:outline-2 group-focus-within/poster:outline-brand"
        >
          {item.posterUrl ? (
            <img src={item.posterUrl} alt="" loading="lazy" className="size-full object-cover" />
          ) : null}
          {item.rating ? (
            <span className="absolute right-0 bottom-0 inline-flex items-center gap-1 rounded-tl-md bg-shade/60 px-2 py-1 font-semibold text-[12px] text-ink tabular-nums backdrop-blur-sm">
              <Star className="size-3 fill-in-flight text-in-flight" aria-hidden="true" />
              {item.rating.toFixed(1)}
            </span>
          ) : null}
        </div>
        <b className="mt-2.5 block truncate font-semibold text-[14px] text-ink">{item.title}</b>
        <span className="mt-0.5 block truncate text-[13px] text-ink-3 tabular-nums">{sub ?? item.releaseYear}</span>
      </Link>
      <SaveMarkMenu
        media={item}
        align="end"
        trigger={(status) => (
          <button
            type="button"
            data-theme="dark"
            aria-label={saveMarkLabel(status, t)}
            className={cn(
              'absolute top-1.5 right-1.5 grid size-9 place-items-center text-ink drop-shadow-[0_1px_4px_color-mix(in_srgb,var(--shadow)_70%,transparent)] transition-opacity focus-visible:opacity-100',
              status === 'none' && 'opacity-0 group-hover/poster:opacity-100',
            )}
          >
            <SaveMarkIcon status={status} className={cn('size-5', status !== 'none' && 'fill-ink/25')} />
          </button>
        )}
      />
    </div>
  )
}

/** A section of a title page (DESIGN.md, No-Card Rule): a heading and a snapping rail. */
export function Rail({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="px-4 pt-10 sm:px-[56px]">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="font-bold text-[20px] text-ink tracking-[-0.01em]">{title}</h2>
        {action}
      </div>
      <div className="airkino-x-scroll -mx-4 flex snap-x scroll-px-4 gap-5 overflow-x-auto px-4 pb-4 sm:-mx-[56px] sm:scroll-px-[56px] sm:px-[56px]">
        {children}
      </div>
    </section>
  )
}
