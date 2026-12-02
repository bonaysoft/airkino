import { useEffect, useState } from 'react'
import { Outlet, useLocation, useMatches, useNavigationType } from 'react-router'
import { AppSidebar } from '@/components/app-shell/app-sidebar'
import { AppTopbar } from '@/components/app-shell/app-topbar'
import { GlobalSearchProvider } from '@/components/app-shell/global-search'
import { MobileHeader } from '@/components/app-shell/mobile-header'
import { routeOwnsPageHeader, type TopbarOverride } from '@/components/app-shell/types'
import { MiniPlayer } from '@/components/music/mini-player'
import { RequestComposerProvider } from '@/components/requests/request-composer'
import { MusicPlayerProvider, useMusicPlayer } from '@/contexts/music-player'
import { ReleaseSearchTasksProvider } from '@/contexts/release-search-tasks'
import { cn } from '@/lib/utils'

export function AuthenticatedShell() {
  return (
    <ReleaseSearchTasksProvider>
      <GlobalSearchProvider>
        <RequestComposerProvider>
          <MusicPlayerProvider>
            <AuthenticatedShellContent />
          </MusicPlayerProvider>
        </RequestComposerProvider>
      </GlobalSearchProvider>
    </ReleaseSearchTasksProvider>
  )
}

function AuthenticatedShellContent() {
  const [topbarOverride, setTopbarOverride] = useState<TopbarOverride | null>(null)
  const ownsPageHeader = useMatches().some((match) => routeOwnsPageHeader(match.handle))
  const { current, book } = useMusicPlayer()

  return (
    <div className="min-h-dvh bg-ground text-ink">
      <AppSidebar />
      <main
        className={cn(
          'relative flex min-h-dvh min-w-0 flex-col lg:pl-[232px]',
          (current || book) && 'pb-[84px] sm:pb-[96px]',
        )}
      >
        <MobileHeader />
        <ScrollToTop />
        {ownsPageHeader ? null : <AppTopbar override={topbarOverride} />}
        <Outlet context={{ setTopbarOverride }} />
      </main>
      <MiniPlayer />
    </div>
  )
}

function ScrollToTop() {
  const location = useLocation()
  const navigationType = useNavigationType()

  useEffect(() => {
    // A page that only changes what is selected in place (Admin › Users) keeps its scroll.
    const keepScroll = (location.state as { keepScroll?: boolean } | null)?.keepScroll
    if (navigationType === 'POP' || !location.key || keepScroll) return
    window.scrollTo({ top: 0, left: 0 })
  }, [location.key, location.state, navigationType])

  return null
}
