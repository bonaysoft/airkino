import { Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchPalette, type SearchPalettePick, shortcutLabel } from '@/components/app-shell/search-palette'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { cn } from '@/lib/utils'

interface GlobalSearchContextValue {
  openSearch: () => void
  /** Opens the palette as a chooser; the picked item goes to `pick.onPick`. */
  openPicker: (pick: SearchPalettePick) => void
}

const GlobalSearchContext = createContext<GlobalSearchContextValue | null>(null)

/** Owns the search palette and the shortcuts that open it from any page. */
export function GlobalSearchProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<SearchPalettePick | null>(null)
  const openSearch = useCallback(() => {
    setPick(null)
    setOpen(true)
  }, [])
  const openPicker = useCallback((next: SearchPalettePick) => {
    setPick(next)
    setOpen(true)
  }, [])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPick(null)
        setOpen((current) => !current)
        return
      }
      if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !isEditable(event.target)) {
        event.preventDefault()
        setPick(null)
        setOpen(true)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  const value = useMemo(() => ({ openSearch, openPicker }), [openSearch, openPicker])
  return (
    <GlobalSearchContext.Provider value={value}>
      {children}
      <SearchPalette open={open} onOpenChange={setOpen} pick={pick} />
    </GlobalSearchContext.Provider>
  )
}

export function useGlobalSearchPalette() {
  const context = useContext(GlobalSearchContext)
  if (!context) throw new Error('GlobalSearchProvider is missing.')
  return context
}

/** The top-bar button that opens the search palette. */
/** The search pill; `compact` is a round search button for a phone's top bar, with the same name. */
export function GlobalSearchTrigger({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { t } = useTranslation()
  const context = useGlobalSearchPalette()
  if (compact) {
    return (
      <button
        type="button"
        onClick={context.openSearch}
        className={cn(
          'grid size-[38px] shrink-0 place-items-center rounded-full border border-line bg-ground/45 text-ink-2 backdrop-blur-[12px] hover:text-ink',
          className,
        )}
      >
        <Search className="size-[18px]" aria-hidden="true" />
        <span className="sr-only">{t('searchTrigger')}</span>
      </button>
    )
  }

  return (
    <Button
      type="button"
      variant="outline"
      onClick={context.openSearch}
      aria-keyshortcuts="Meta+K Control+K /"
      className={cn(
        'h-[38px] justify-start gap-2.5 rounded-full border border-line bg-ground/45 pr-3 pl-3.5 font-normal text-[14px] text-ink-3 backdrop-blur-[12px] hover:bg-ground/60 hover:text-ink-2',
        className,
      )}
    >
      <Search aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-left">{t('searchTrigger')}</span>
      <Kbd aria-hidden="true" className="hidden md:inline-flex">
        {shortcutLabel()}
      </Kbd>
    </Button>
  )
}

function isEditable(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}
