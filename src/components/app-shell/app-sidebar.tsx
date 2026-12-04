import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'
import { isNavigationItemActive, visibleNavigationGroups } from '@/components/app-shell/navigation'
import { UserPanel } from '@/components/app-shell/user-panel'
import { useAuth } from '@/contexts/auth'
import { useAppRuntimeConfig } from '@/hooks/use-admin-queries'
import { usePendingRequestCount } from '@/hooks/use-request-queries'
import { cn } from '@/lib/utils'

/** The fixed 232px rail (DESIGN.md, Layout): solid ground beside the content, content items first. */
export function AppSidebar() {
  return (
    <nav className="fixed inset-y-0 left-0 z-50 hidden w-[232px] flex-col border-line border-r bg-rail px-3.5 pt-[22px] pb-3.5 lg:flex">
      <div className="px-2.5 pt-1 pb-[22px]">
        <AppBrand />
      </div>
      <div className="airkino-y-scroll -mr-3 min-h-0 flex-1 overflow-y-auto pr-1">
        <AppNavigationMenu />
      </div>
      <div className="pt-2">
        <UserPanel />
      </div>
    </nav>
  )
}

/** The chest-and-gem mark as drawn in docs/brand (mark-on-dark / mark-on-light): chest in `ink`, gem in `brand-gem`, no tile. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="8 8 48 48" aria-hidden="true" className={cn('size-6 shrink-0', className)}>
      <g transform="translate(0 -1)" fill="var(--ink)">
        <path d="M10 26C10 10 54 10 54 26Z" />
        <rect x="10" y="31" width="44" height="21" rx="5" />
        <path
          d="M32 18.5 41 28.5 32 38.5 23 28.5Z"
          fill="var(--brand-gem)"
          stroke="var(--ground)"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  )
}

export function AppBrand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link
      to="/"
      className="flex items-center gap-2.5 font-bold text-[19px] text-ink tracking-[-0.01em]"
      onClick={onNavigate}
    >
      <BrandMark />
      Airkino
    </Link>
  )
}

/** The grouped app menu, shared by the desktop rail and the phone drawer. */
export function AppNavigationMenu({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation()
  const { isAdmin } = useAuth()
  const location = useLocation()
  const pendingRequests = usePendingRequestCount(isAdmin)
  const novelsEnabled = useAppRuntimeConfig().data?.novelsEnabled === true

  return (
    <ul aria-label={t('mainNavigation')} className="flex flex-col gap-0.5">
      {visibleNavigationGroups(isAdmin, novelsEnabled).map((group) => (
        <Fragment key={group.id}>
          {group.labelKey ? (
            <li className="mt-5 px-2.5 pb-1.5 font-semibold text-[12px] text-ink-3" data-nav-group-label>
              {t(group.labelKey)}
            </li>
          ) : null}
          {group.items.map((item) => {
            const label = t(item.labelKey)
            const Icon = item.icon
            const active = isNavigationItemActive(item, location, isAdmin)
            const small = group.id !== 'content'
            return (
              <li key={item.to}>
                <Link
                  to={item.to}
                  onClick={onNavigate}
                  data-active={active ? '' : undefined}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-3 rounded-[10px] px-2.5 font-medium text-ink-2 transition-colors hover:bg-glass hover:text-ink focus-visible:outline-2 focus-visible:outline-brand',
                    small ? 'py-[7px] text-[14px]' : 'py-[9px] text-[15px]',
                    active && 'bg-glass-hover text-ink',
                  )}
                >
                  <Icon className={cn('shrink-0', small ? 'size-[17px]' : 'size-5')} strokeWidth={1.8} />
                  <span>{label}</span>
                  {item.badge === 'pendingRequests' && pendingRequests ? (
                    <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-ink px-1.5 font-bold text-[12px] text-ground tabular-nums">
                      <span aria-hidden="true">{pendingRequests}</span>
                      <span className="sr-only">{t('requestsPendingBadge', { count: pendingRequests })}</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            )
          })}
        </Fragment>
      ))}
    </ul>
  )
}
