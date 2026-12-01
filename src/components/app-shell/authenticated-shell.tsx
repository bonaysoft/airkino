import type { CSSProperties } from 'react'
import { useEffect, useState } from 'react'
import { Outlet, useLocation, useMatches, useNavigationType } from 'react-router'
import { AppSidebar } from '@/components/app-shell/app-sidebar'
import { AppTopbar } from '@/components/app-shell/app-topbar'
import { GlobalSearchProvider } from '@/components/app-shell/global-search'
import { MobileHeader } from '@/components/app-shell/mobile-header'
import { routeOwnsPageHeader, type TopbarOverride } from '@/components/app-shell/types'
import { RequestComposerProvider } from '@/components/requests/request-composer'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { ReleaseSearchTasksProvider } from '@/contexts/release-search-tasks'

export function AuthenticatedShell() {
  return (
    <ReleaseSearchTasksProvider>
      <GlobalSearchProvider>
        <RequestComposerProvider>
          <AuthenticatedShellContent />
        </RequestComposerProvider>
      </GlobalSearchProvider>
    </ReleaseSearchTasksProvider>
  )
}

function AuthenticatedShellContent() {
  const [topbarOverride, setTopbarOverride] = useState<TopbarOverride | null>(null)
  const ownsPageHeader = useMatches().some((match) => routeOwnsPageHeader(match.handle))

  return (
    <SidebarProvider style={{ '--sidebar-width': '17.5rem' } as CSSProperties}>
      <AppSidebar />
      <SidebarInset className="min-h-dvh min-w-0 basis-0 bg-muted/40 text-foreground">
        <MobileHeader />
        <ScrollToTop />
        {ownsPageHeader ? null : <AppTopbar override={topbarOverride} />}
        <Outlet context={{ setTopbarOverride }} />
      </SidebarInset>
    </SidebarProvider>
  )
}

function ScrollToTop() {
  const location = useLocation()
  const navigationType = useNavigationType()

  useEffect(() => {
    if (navigationType === 'POP' || !location.key) return
    window.scrollTo({ top: 0, left: 0 })
  }, [location.key, navigationType])

  return null
}
