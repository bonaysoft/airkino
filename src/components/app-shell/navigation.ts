import type { LucideIcon } from 'lucide-react'
import {
  Bookmark,
  BookOpen,
  CalendarDays,
  Database,
  Disc3,
  DownloadCloud,
  Film,
  HardDrive,
  Home,
  Search,
  Server,
  Sparkles,
  Tv,
} from 'lucide-react'

export interface NavigationItem {
  labelKey: string
  icon: LucideIcon
  to: string
  /** Paths under this prefix highlight the item; defaults to `to`. */
  matchPrefix?: string
}

export interface NavigationGroup {
  id: 'discover' | 'mine' | 'system'
  labelKey: string
  adminOnly: boolean
  items: NavigationItem[]
}

export const navigationGroups: NavigationGroup[] = [
  {
    id: 'discover',
    labelKey: 'navGroupDiscover',
    adminOnly: false,
    items: [
      { labelKey: 'home', icon: Home, to: '/' },
      { labelKey: 'movies', icon: Film, to: '/movies' },
      { labelKey: 'series', icon: Tv, to: '/series' },
      { labelKey: 'animations', icon: Sparkles, to: '/animations' },
      { labelKey: 'music', icon: Disc3, to: '/music' },
      { labelKey: 'books', icon: BookOpen, to: '/books' },
    ],
  },
  {
    id: 'mine',
    labelKey: 'navGroupMine',
    adminOnly: false,
    items: [
      { labelKey: 'library', icon: Bookmark, to: '/library/media', matchPrefix: '/library' },
      { labelKey: 'calendar', icon: CalendarDays, to: '/calendar' },
      { labelKey: 'downloads', icon: DownloadCloud, to: '/downloads' },
    ],
  },
  {
    id: 'system',
    labelKey: 'navGroupSystem',
    adminOnly: true,
    items: [
      { labelKey: 'downloaders', icon: Server, to: '/admin/downloaders' },
      { labelKey: 'storages', icon: HardDrive, to: '/admin/storages' },
      { labelKey: 'mediaSources', icon: Database, to: '/admin/media-sources' },
      { labelKey: 'indexers', icon: Search, to: '/admin/indexers' },
    ],
  },
]

export function visibleNavigationGroups(isAdmin: boolean): NavigationGroup[] {
  return navigationGroups.filter((group) => isAdmin || !group.adminOnly)
}

export function isNavigationItemActive(item: NavigationItem, pathname: string): boolean {
  const prefix = item.matchPrefix ?? item.to
  if (prefix === '/') return pathname === '/'
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}
