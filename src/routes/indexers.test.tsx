import { BUILTIN_KNABEN_INDEXER_ID, DEFAULT_KNABEN_ENDPOINT, type IndexerSummary } from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const builtinKnaben: IndexerSummary = {
  id: BUILTIN_KNABEN_INDEXER_ID,
  description: 'Built-in Knaben public torrent search',
  kind: 'knaben',
  endpoint: DEFAULT_KNABEN_ENDPOINT,
  enabled: true,
  builtIn: true,
  healthStatus: 'unknown',
  healthMessage: null,
  healthCheckedAt: null,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
}

describe('IndexersPage', () => {
  it('renders the built-in Knaben indexer and allows toggling it off', async () => {
    let patchedEnabled: boolean | undefined
    server.use(
      http.get('/api/indexers', () => HttpResponse.json({ items: [builtinKnaben] })),
      http.patch(`/api/indexers/${BUILTIN_KNABEN_INDEXER_ID}`, async ({ request }) => {
        const body = (await request.json()) as { enabled?: boolean }
        patchedEnabled = body.enabled
        return HttpResponse.json({ ...builtinKnaben, enabled: Boolean(body.enabled) })
      }),
    )

    renderApp('/admin/indexers')

    expect(await screen.findByText('Knaben')).toBeInTheDocument()
    expect(screen.getByText(DEFAULT_KNABEN_ENDPOINT)).toBeInTheDocument()

    const toggle = screen.getByRole('switch')
    fireEvent.click(toggle)

    await waitFor(() => {
      expect(patchedEnabled).toBe(false)
    })
  })

  it('opens the create flow from the header primary action [spec: navigation/admin-actions]', async () => {
    server.use(http.get('/api/indexers', () => HttpResponse.json({ items: [builtinKnaben] })))
    renderApp('/admin/indexers')

    const header = (await screen.findByRole('heading', { level: 1, name: 'Indexers' })).closest('header')
    if (!header) throw new Error('Expected the indexers page header.')
    fireEvent.click(within(header).getByRole('button', { name: 'Add indexer' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Add indexer' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Add indexer' })).toBeInTheDocument()
  })
})
