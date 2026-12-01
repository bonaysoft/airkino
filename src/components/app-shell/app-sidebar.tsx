import { Clapperboard } from 'lucide-react'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, useLocation } from 'react-router'
import { isNavigationItemActive, visibleNavigationGroups } from '@/components/app-shell/navigation'
import { UserPanel } from '@/components/app-shell/user-panel'
import { Separator } from '@/components/ui/separator'
import {
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  Sidebar as SidebarRoot,
} from '@/components/ui/sidebar'
import { useAuth } from '@/contexts/auth'
import { usePendingRequestCount } from '@/hooks/use-request-queries'
import { cn } from '@/lib/utils'

export function AppSidebar() {
  return (
    <div className="hidden lg:block">
      <SidebarRoot collapsible="offcanvas" className="dark border-sidebar-border border-r">
        <SidebarHeader className="p-5">
          <AppBrand />
        </SidebarHeader>

        <SidebarContent className="px-3">
          <AppNavigationMenu />
        </SidebarContent>

        <SidebarFooter className="mt-auto p-3">
          <UserPanel />
        </SidebarFooter>
      </SidebarRoot>
    </div>
  )
}

export function AppBrand({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation()

  return (
    <Link to="/" className="flex items-center gap-3" onClick={onNavigate}>
      <span className="flex size-11 items-center justify-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground shadow-lg shadow-sidebar-primary/30">
        <Clapperboard className="size-5" />
      </span>
      <span>
        <span className="block font-semibold text-sidebar-foreground text-xl">Airkino</span>
        <span className="block text-muted-foreground text-xs">{t('privateDesk')}</span>
      </span>
    </Link>
  )
}

/** The grouped app menu, shared by the desktop sidebar and the phone drawer. */
export function AppNavigationMenu({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation()
  const { isAdmin } = useAuth()
  const { pathname } = useLocation()
  const pendingRequests = usePendingRequestCount(isAdmin)

  return (
    <SidebarMenu aria-label={t('mainNavigation')}>
      {visibleNavigationGroups(isAdmin).map((group, index) => (
        <Fragment key={group.id}>
          <SidebarMenuItem className={cn('py-2', index === 0 && 'pt-0')}>
            {index > 0 ? <Separator className="bg-sidebar-border" /> : null}
            <div
              className={cn(
                'flex items-center gap-1.5 px-2 font-medium text-muted-foreground text-xs uppercase tracking-wide',
                index > 0 && 'pt-3',
              )}
            >
              <span data-nav-group-label>{t(group.labelKey)}</span>
              {group.adminOnly ? (
                <span className="rounded-[5px] bg-sidebar-primary/25 px-1.5 py-px text-[10px] text-sidebar-foreground/80 normal-case tracking-normal">
                  {t('adminBadge')}
                </span>
              ) : null}
            </div>
          </SidebarMenuItem>
          {group.items.map((item) => {
            const label = t(item.labelKey)
            const Icon = item.icon
            return (
              <SidebarMenuItem key={item.to}>
                <SidebarMenuButton
                  render={<NavLink to={item.to} onClick={onNavigate} />}
                  isActive={isNavigationItemActive(item, pathname)}
                  size="lg"
                  tooltip={label}
                  className="h-11 rounded-xl"
                >
                  <Icon />
                  <span>{label}</span>
                  {item.badge === 'pendingRequests' && pendingRequests ? (
                    <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-sidebar-primary px-1.5 font-semibold text-[11px] text-sidebar-primary-foreground tabular-nums">
                      <span aria-hidden="true">{pendingRequests}</span>
                      <span className="sr-only">{t('requestsPendingBadge', { count: pendingRequests })}</span>
                    </span>
                  ) : null}
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          })}
        </Fragment>
      ))}
    </SidebarMenu>
  )
}
