import { type RefObject, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/** Whether the element's text runs past its clamp, measured again as it resizes or the text changes. */
export function useClamped(ref: RefObject<HTMLElement | null>, text: string): boolean {
  const [clamped, setClamped] = useState(false)
  useEffect(() => {
    const element = ref.current
    // Measured again whenever the text changes, since a new text may fit where the old one did not.
    if (!text || !element || typeof ResizeObserver === 'undefined') {
      setClamped(false)
      return
    }
    const measure = () => setClamped(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, text])
  return clamped
}

/**
 * A long text (a description, an overview, a biography) kept to a few lines in a header, so the
 * header's layout never moves: More opens the whole text in a dialog. It names where the text is
 * from when a source is given.
 */
export function TextExcerpt({
  text,
  title,
  label,
  source,
  className,
  textClassName,
}: {
  text: string
  /** What the dialog is headed with: the work's or the person's name. */
  title: string
  /** What the text is, under the dialog's title: Description, Overview, Biography. */
  label: string
  source?: { label: string; url: string | null }
  className?: string
  /** The excerpt's type and its clamp, which differ by page. */
  textClassName?: string
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLParagraphElement>(null)
  const clamped = useClamped(ref, text)
  const from = source ? (
    source.url ? (
      <a href={source.url} target="_blank" rel="noreferrer" className="text-ink-3 hover:underline">
        {source.label}
      </a>
    ) : (
      <span className="text-ink-3">{source.label}</span>
    )
  ) : null
  return (
    <div className={cn('max-w-[680px]', className)}>
      <p
        ref={ref}
        className={cn('line-clamp-3 whitespace-pre-line text-[15px] text-ink-2 leading-[1.65]', textClassName)}
      >
        {text}
      </p>
      {clamped || from ? (
        <div className="mt-1.5 flex gap-4 font-semibold text-[13px]">
          {clamped ? (
            <button type="button" className="text-ink hover:underline" onClick={() => setOpen(true)}>
              {t('titleOverviewMore')}
            </button>
          ) : null}
          {from}
        </div>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] gap-0 overflow-hidden rounded-[18px] border border-line bg-ground-raise p-0 text-ink ring-0 sm:max-w-[620px]">
          <header className="px-6 pt-[22px] pr-14 pb-3">
            <DialogTitle className="font-bold text-[20px] text-ink">{title}</DialogTitle>
            <DialogDescription className="mt-1 text-[13px] text-ink-3">{label}</DialogDescription>
          </header>
          <div className="max-h-[60vh] overflow-y-auto px-6 pb-6">
            <p className="whitespace-pre-line text-[15px] text-ink-2 leading-[1.75]">{text}</p>
            {from ? <div className="mt-4 font-semibold text-[13px]">{from}</div> : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
