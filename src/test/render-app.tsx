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

/**
 * Renders the real route tree at `path` for a signed-in user, with the API
 * served by MSW. Register page-specific handlers with `server.use` first.
 */
export function renderApp(path: string, { role = 'admin' }: { role?: SessionUser['role'] } = {}) {
  server.use(
    http.get('/auth/session', () =>
      HttpResponse.json({
        user: {
          id: `${role}-1`,
          issuer: 'https://issuer.airkino.test',
          subject: `${role}-subject`,
          name: role === 'admin' ? 'Test Admin' : 'Test User',
          email: null,
          image: null,
          role,
        },
      }),
    ),
    http.get('/api/library/states', () => HttpResponse.json({ items: [] })),
    http.get('/api/library/music/collections', () => HttpResponse.json({ items: [] })),
  )
  // The sidebar counts pending requests for administrators; a test may serve its own requests first.
  const servesRequests = server
    .listHandlers()
    .some((handler) => handler instanceof HttpHandler && handler.info.path === '/api/requests')
  if (!servesRequests) {
    server.use(
      http.get('/api/requests', () =>
        HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 1, totalItems: 0, totalPages: 0 } }),
      ),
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
  return { ...view, router }
}
