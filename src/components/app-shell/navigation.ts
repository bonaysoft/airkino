import type { LucideIcon } from 'lucide-react'
import {
  Bell,
  BookOpen,
  CalendarDays,
  Clock3,
  Database,
  Film,
  Globe,
  Home,
  Inbox,
  ListMusic,
  ListTodo,
  Monitor,
  Music,
  ScrollText,
  Search,
  Server,
  Tag,
  Users,
} from 'lucide-react'

export interface NavigationItem {
  labelKey: string
  icon: LucideIcon
  to: string
  /** Paths under any of these prefixes highlight the item; defaults to the path of `to`. */
  matchPrefixes?: string[]
  /** Only the path of `to` itself highlights the item, not the paths under it. */
  exact?: boolean
  /**
   * A query parameter that tells two items on one path apart, for administrators only:
   * the item is active when the parameter has this value (null: when it is absent).
   */
  matchSearch?: { key: string; value: string | null }
  /** A live count shown beside the label: pending requests, for administrators only. */
  badge?: 'pendingRequests'
}

export interface NavigationGroup {
  id: 'content' | 'mine' | 'admin'
  /** Content comes first and carries no label (DESIGN.md, navigation rail). */
  labelKey: string | null
  adminOnly: boolean
  items: NavigationItem[]
}

/**
 * The rail from the redesign's information architecture. Pages the redesign has not built yet
 * point at the existing page that does that job today.
 */
/** Where an administrator lands after creating a fresh instance. */
export const ADMIN_OVERVIEW_PATH = '/admin'

export const navigationGroups: NavigationGroup[] = [
  {
    id: 'content',
    labelKey: null,
    adminOnly: false,
    items: [
      { labelKey: 'navHome', icon: Home, to: '/' },
      {
        labelKey: 'navFilmsSeries',
        icon: Film,
        to: '/films',
        matchPrefixes: ['/films', '/movies', '/series', '/animations', '/library/media', '/people', '/collections'],
      },
      // Imported music playlists and albums are Music's saved collections, not Mine → Playlists.
      { labelKey: 'navMusic', icon: Music, to: '/music', matchPrefixes: ['/music', '/library/music'] },
      { labelKey: 'navBooks', icon: BookOpen, to: '/books', matchPrefixes: ['/books'] },
      { labelKey: 'navNovels', icon: ScrollText, to: '/novels/discover', matchPrefixes: ['/novels'] },
    ],
  },
  {
    id: 'mine',
    labelKey: 'navGroupMine',
    adminOnly: false,
    items: [
      { labelKey: 'navMediaRequests', icon: Clock3, to: '/requests' },
      { labelKey: 'navCalendar', icon: CalendarDays, to: '/calendar' },
      { labelKey: 'navPlaylists', icon: ListMusic, to: '/playlists' },
    ],
  },
  {
    id: 'admin',
    labelKey: 'navGroupAdmin',
    adminOnly: true,
    items: [
      { labelKey: 'navAdminOverview', icon: Monitor, to: ADMIN_OVERVIEW_PATH, exact: true },
      { labelKey: 'navAdminRequests', icon: Inbox, to: '/admin/requests', badge: 'pendingRequests' },
      { labelKey: 'navAdminStorages', icon: Database, to: '/admin/storages' },
      { labelKey: 'navAdminDownloads', icon: Server, to: '/admin/downloaders' },
      { labelKey: 'navAdminIndexers', icon: Search, to: '/admin/indexers' },
      { labelKey: 'navAdminMetadata', icon: Tag, to: '/admin/media-sources' },
      { labelKey: 'navAdminUsers', icon: Users, to: '/admin/users' },
      { labelKey: 'navAdminNotifications', icon: Bell, to: '/admin/notifications' },
      { labelKey: 'navAdminBackgroundTasks', icon: ListTodo, to: '/admin/background-tasks' },
      { labelKey: 'navAdminSite', icon: Globe, to: '/admin/site' },
    ],
  },
]

export function visibleNavigationGroups(isAdmin: boolean, novelsEnabled: boolean): NavigationGroup[] {
  return navigationGroups
    .filter((group) => isAdmin || !group.adminOnly)
    .map((group) =>
      novelsEnabled || group.id !== 'content'
        ? group
        : {
            ...group,
            items: group.items.filter((item) => item.labelKey !== 'navNovels'),
          },
    )
}

export function isNavigationItemActive(
  item: NavigationItem,
  location: { pathname: string; search?: string },
  isAdmin = false,
): boolean {
  const [path] = item.to.split('?')
  const prefixes = item.matchPrefixes ?? [path]
  const { pathname } = location
  if (item.exact) return pathname === path
  const onPath = prefixes.some((prefix) =>
    prefix === '/' ? pathname === '/' : pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
  if (!onPath) return false
  if (!item.matchSearch || !isAdmin) return true
  const params = new URLSearchParams(location.search ?? '')
  return params.get(item.matchSearch.key) === item.matchSearch.value
}
