import { Menu } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppBrand, AppNavigationMenu, BrandMark } from '@/components/app-shell/app-sidebar'
import { UserPanel } from '@/components/app-shell/user-panel'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'

export function MobileHeader() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)

  return (
    <header className="relative z-40 border-line border-b bg-ground/80 px-4 py-2.5 backdrop-blur-xl lg:hidden">
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          className="-ml-2 h-11 gap-2 px-2 font-semibold text-base"
          onClick={() => setOpen(true)}
          aria-label={t('openNavigation')}
        >
          <BrandMark />
          Airkino
          <Menu className="size-4 text-muted-foreground" />
        </Button>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-[16rem] max-w-[82vw] gap-0 bg-ground-raise p-0 text-ink">
          <SheetHeader className="p-5">
            <SheetTitle>
              <AppBrand onNavigate={close} />
            </SheetTitle>
            <SheetDescription className="sr-only">{t('mainNavigation')}</SheetDescription>
          </SheetHeader>

          <nav className="airkino-y-scroll flex min-h-0 flex-1 flex-col overflow-y-auto pb-3 pl-3 pr-1">
            <AppNavigationMenu onNavigate={close} />
          </nav>

          <div className="mt-auto p-3">
            <UserPanel placement="mobile-menu" />
          </div>
        </SheetContent>
      </Sheet>
    </header>
  )
}
