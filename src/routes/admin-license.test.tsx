import type { EditionSummary } from '@shared/editions'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { editionSummary } from '@/test/edition'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const full = { storages: 1, downloadNodes: 1, members: 5, indexers: 1, notificationChannels: 1, listLinks: 0 }
const ACCOUNT = { id: 'acc_1', name: 'Saltbo' }

const pro = editionSummary({
  edition: 'pro',
  used: full,
  account: ACCOUNT,
  license: { id: 'lic_pro', edition: 'pro', syncedAt: new Date().toISOString() },
})

function serveEdition(initial: EditionSummary) {
  const state = { edition: initial, syncs: 0 }
  server.use(
    http.get('/api/edition', () => HttpResponse.json(state.edition)),
    http.get('/api/license', () =>
      HttpResponse.json({ configured: true, services: [], ...(state.edition.account ? { account: ACCOUNT } : {}) }),
    ),
    http.get('/api/downloaders', () => HttpResponse.json({ items: [] })),
    http.post('/api/license/syncs', () => {
      state.syncs += 1
      return HttpResponse.json({
        configured: true,
        services: [],
        ...(state.edition.account ? { account: state.edition.account } : {}),
      })
    }),
  )
  return state
}

describe('Admin › License', () => {
  it('shows Community usage against each limit beside what Pro unlocks, bought on Charter with no code [spec: editions/license-page]', async () => {
    const state = serveEdition(editionSummary({ used: full, proPurchaseUrl: 'https://buy.test/pro' }))
    renderApp('/admin/license')

    const community = await screen.findByRole('region', { name: 'Community' })
    expect(within(community).getByText('Free to use. The 6 items below have limits; 5 are full')).toBeInTheDocument()
    const storages = within(community).getByText('Storages').closest('li') as HTMLElement
    expect(within(storages).getByText('1 / 1')).toBeInTheDocument()
    expect(storages).toHaveAttribute('data-full', 'true')
    const lists = within(community).getByText('Synced lists').closest('li') as HTMLElement
    expect(within(lists).getByText('0 / 1')).toBeInTheDocument()
    expect(lists).not.toHaveAttribute('data-full')
    expect(within(community).getByText('(the built-in Knaben is not counted)', { exact: false })).toBeInTheDocument()

    const offer = screen.getByRole('region', { name: 'Airkino Pro' })
    expect(within(offer).getByRole('link', { name: 'Buy Pro' })).toHaveAttribute('href', 'https://buy.test/pro')
    expect(within(offer).getByText('Machine-translated subtitles')).toBeInTheDocument()
    expect(within(offer).getByText(/Buy Pro for this instance in your cloud account/u)).toBeInTheDocument()
    expect(within(offer).queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'In both editions' })).toBeInTheDocument()
    expect(screen.getByText('Play while downloading')).toBeInTheDocument()

    // Bought on Charter: a sync brings Pro in, with no redeploy.
    state.edition = pro
    fireEvent.click(within(offer).getByRole('button', { name: 'Bought it? Sync now' }))
    await screen.findByText(/Everything is unlocked/u)
    expect(state.syncs).toBe(1)
    expect(screen.queryByRole('region', { name: 'Community' })).not.toBeInTheDocument()
  })

  it('shows the license details and usage without limits on Pro [spec: editions/license-page]', async () => {
    serveEdition(pro)
    renderApp('/admin/license')
    const card = await screen.findByRole('region', { name: 'Airkino Pro' })
    expect(within(card).getByText('Saltbo')).toBeInTheDocument()
    expect(within(card).getByText('pro')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Sync now' })).toBeInTheDocument()
    expect(screen.queryByText('1 / 1')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Community' })).not.toBeInTheDocument()
  })

  it('connects the instance to a cloud account with a code approved on Charter [spec: hosted/connect-account]', async () => {
    const state = serveEdition(editionSummary())
    let claims = 0
    server.use(
      http.post('/api/license/claims', () => {
        claims += 1
        return HttpResponse.json(
          {
            userCode: 'WDJB-MJHT',
            verificationUri: 'https://charter.test/claim',
            verificationUriComplete: 'https://charter.test/claim?code=WDJB-MJHT',
            expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          },
          { status: 201 },
        )
      }),
    )
    renderApp('/admin/license')

    const account = await screen.findByRole('region', { name: 'No cloud account connected' })
    expect(within(account).getByText(/free monthly allowance of hosted download/u)).toBeInTheDocument()
    fireEvent.click(within(account).getByRole('button', { name: 'Connect cloud account' }))

    // The code and the link to approve it on Charter; the page syncs until the account appears.
    expect(await within(account).findByText('WDJB-MJHT')).toBeInTheDocument()
    expect(within(account).getByRole('link', { name: 'Approve in your cloud account' })).toHaveAttribute(
      'href',
      'https://charter.test/claim?code=WDJB-MJHT',
    )
    await waitFor(() => expect(state.syncs).toBeGreaterThan(0))
    expect(claims).toBe(1)

    // Approved on Charter: the next sync names the account.
    state.edition = editionSummary({ account: ACCOUNT })
    const connected = await screen.findByRole('region', { name: 'Saltbo' }, { timeout: 8_000 })
    expect(within(connected).getByRole('link', { name: 'Manage account' })).toHaveAttribute(
      'href',
      'https://charter.test/instances',
    )
    expect(within(connected).queryByText('WDJB-MJHT')).not.toBeInTheDocument()

    // Released on Charter: a sync shows it is not connected again.
    state.edition = editionSummary()
    fireEvent.click(within(connected).getByRole('button', { name: 'Sync now' }))
    const released = await screen.findByRole('region', { name: 'No cloud account connected' })
    // The approved code is spent: the page offers a new claim, not the old code.
    expect(within(released).queryByText('WDJB-MJHT')).not.toBeInTheDocument()
    expect(within(released).getByRole('button', { name: 'Connect cloud account' })).toBeInTheDocument()
  }, 15_000)

  it('cannot connect an account or buy Pro when no Charter is configured', async () => {
    serveEdition(editionSummary({ licensing: false, manageUrl: null }))
    renderApp('/admin/license')
    expect(
      await screen.findAllByText('This instance is not set up with the licensing service', { exact: false }),
    ).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Connect cloud account' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Bought it? Sync now' })).not.toBeInTheDocument()
  })
})
