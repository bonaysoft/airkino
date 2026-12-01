import { Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchPalette, shortcutLabel } from '@/components/app-shell/search-palette'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { cn } from '@/lib/utils'

interface GlobalSearchContextValue {
  openSearch: () => void
}

const GlobalSearchContext = createContext<GlobalSearchContextValue | null>(null)

/** Owns the search palette and the shortcuts that open it from any page. */
export function GlobalSearchProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const openSearch = useCallback(() => setOpen(true), [])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((current) => !current)
        return
      }
      if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !isEditable(event.target)) {
        event.preventDefault()
        setOpen(true)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  const value = useMemo(() => ({ openSearch }), [openSearch])
  return (
    <GlobalSearchContext.Provider value={value}>
      {children}
      <SearchPalette open={open} onOpenChange={setOpen} />
    </GlobalSearchContext.Provider>
  )
}

/** The top-bar button that opens the search palette. */
export function GlobalSearchTrigger({ className }: { className?: string }) {
  const { t } = useTranslation()
  const context = useContext(GlobalSearchContext)
  if (!context) throw new Error('GlobalSearchProvider is missing.')

  return (
    <Button
      type="button"
      variant="outline"
      onClick={context.openSearch}
      aria-keyshortcuts="Meta+K Control+K /"
      className={cn(
        'h-10 justify-start gap-2.5 rounded-full border-0 bg-card/80 pr-2 pl-3.5 font-normal text-muted-foreground shadow-xs ring-1 ring-input ring-inset hover:bg-card hover:text-muted-foreground hover:ring-primary/40',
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
