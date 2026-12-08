import { useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation, useMatches, useNavigationType } from 'react-router'
import { AppSidebar } from '@/components/app-shell/app-sidebar'
import { AppTopbar } from '@/components/app-shell/app-topbar'
import { GlobalSearchProvider } from '@/components/app-shell/global-search'
import { MobileHeader } from '@/components/app-shell/mobile-header'
import { routeOwnsPageHeader, type TopbarOverride } from '@/components/app-shell/types'
import { MiniPlayer } from '@/components/music/mini-player'
import { RequestComposerProvider } from '@/components/requests/request-composer'
import { useAuth } from '@/contexts/auth'
import { MusicPlayerProvider, useMusicPlayer } from '@/contexts/music-player'
import { useOnboarding } from '@/hooks/use-onboarding'
import { cn } from '@/lib/utils'

export function AuthenticatedShell() {
  return (
    <GlobalSearchProvider>
      <RequestComposerProvider>
        <MusicPlayerProvider>
          <AuthenticatedShellContent />
        </MusicPlayerProvider>
      </RequestComposerProvider>
    </GlobalSearchProvider>
  )
}

function AuthenticatedShellContent() {
  const { isAdmin } = useAuth()
  const onboarding = useOnboarding(isAdmin)
  const [topbarOverride, setTopbarOverride] = useState<TopbarOverride | null>(null)
  const ownsPageHeader = useMatches().some((match) => routeOwnsPageHeader(match.handle))
  const { current, book } = useMusicPlayer()

  if (isAdmin && onboarding.data?.required) {
    return <Navigate to="/onboarding" replace />
  }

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
    const keepScroll = (location.state as { keepScroll?: boolean } | null)?.keepScroll
    if (navigationType === 'POP' || !location.key || keepScroll) return
    window.scrollTo({ top: 0, left: 0 })
  }, [location.key, location.state, navigationType])

  return null
}
