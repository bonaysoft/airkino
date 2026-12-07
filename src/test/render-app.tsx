import type { TitleAvailability } from '@shared/types/views'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { HttpHandler, HttpResponse, http } from 'msw'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import '@/i18n'
import type { SessionUser } from '@/lib/identity'
import { appRoutes } from '@/routes/router'
import { server } from '@/test/msw'

/** What /auth/session answers; a function answers each request afresh. */
type SessionBody = Record<string, unknown> | (() => Record<string, unknown>)

/**
 * Renders the real route tree at `path` for a signed-in user (or the given
 * session), with the API served by MSW. Register page-specific handlers with
 * `server.use` first.
 */
export function renderApp(
  path: string,
  { role = 'admin', session }: { role?: SessionUser['role']; session?: SessionBody } = {},
) {
  const serves = (path: string) =>
    server.listHandlers().some((handler) => handler instanceof HttpHandler && handler.info.path === path)
  if (!serves('/api/config')) {
    const source = { connection: 'proxy', configured: true, proxyAvailable: true }
    server.use(
      http.get('/api/config', () =>
        HttpResponse.json({
          tmdb: { ...source, language: 'en-US' },
          musicbrainz: source,
          openlibrary: source,
        }),
      ),
    )
  }
  // A test may serve its own library state first.
  if (!serves('/api/library/states')) {
    server.use(http.get('/api/library/states', () => HttpResponse.json({ items: [] })))
  }
  if (!serves('/auth/backdrops')) {
    server.use(http.get('/auth/backdrops', () => HttpResponse.json({ items: [] })))
  }
  server.use(
    http.get('/auth/session', () =>
      HttpResponse.json(
        session
          ? typeof session === 'function'
            ? session()
            : session
          : {
              user: {
                id: `${role}-1`,
                name: role === 'admin' ? 'Test Admin' : 'Test User',
                email: null,
                image: null,
                role,
                mustChangePassword: false,
              },
              passwordReset: 'administrator',
            },
      ),
    ),
    http.get('/api/library/music/collections', () => HttpResponse.json({ items: [] })),
  )
  // The sidebar counts pending requests for administrators; a test may serve its own requests first.
  if (!serves('/api/requests')) {
    server.use(
      http.get('/api/requests', () =>
        HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 1, totalItems: 0, totalPages: 0 } }),
      ),
    )
  }
  // The top bar's bell reads the member's inbox; by default it is empty.
  if (!serves('/api/me/inbox/messages')) {
    server.use(
      http.get('/api/me/inbox/messages', () => HttpResponse.json({ items: [], unreadCount: 0, nextCursor: null })),
    )
  }
  // Pages that list downloads see none by default.
  if (!serves('/api/downloads')) {
    server.use(
      http.get('/api/downloads', () =>
        HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 1, totalItems: 0, totalPages: 0 } }),
      ),
    )
  }
  // Title pages ask where a title stands; by default nothing is in the library.
  if (!serves('/api/availability')) {
    server.use(
      http.get('/api/availability', ({ request }) => {
        const keys = new URL(request.url).searchParams.get('mediaKeys')?.split(',') ?? []
        return HttpResponse.json({ items: keys.map(noAvailability) })
      }),
    )
  }
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...view, router, queryClient }
}

/** A title nobody has asked for and the library does not hold. */
export function noAvailability(mediaKey: string): TitleAvailability {
  return {
    mediaKey,
    kind: mediaKey.includes(':tv:') ? 'tv' : 'movie',
    state: 'none',
    versions: [],
    seasons: [],
    downloads: [],
    requests: [],
  }
}
