import type { EditionSummary } from '@shared/editions'
import { fireEvent, screen, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { editionSummary } from '@/test/edition'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const full = { storages: 1, downloadNodes: 1, members: 5, indexers: 1, notificationChannels: 1, listLinks: 0 }

const pro = editionSummary({
  edition: 'pro',
  used: full,
  license: {
    id: 'lic_pro',
    holder: 'saltbo',
    grantedAt: '2026-12-02T08:00:00.000Z',
    codeHint: 'AK-PRO-••••-7Q2M',
    syncedAt: new Date().toISOString(),
  },
  hostedDownload: { ...editionSummary().hostedDownload, includedUntil: '2027-12-02T12:00:00.000Z' },
})

function serveEdition(initial: EditionSummary) {
  let current = initial
  const codes: string[] = []
  server.use(
    http.get('/api/edition', () => HttpResponse.json(current)),
    http.get('/api/license', () => HttpResponse.json({ configured: true })),
    http.get('/api/downloaders', () => HttpResponse.json({ items: [] })),
    http.post('/api/license/activations', async ({ request }) => {
      const { licenseCode } = (await request.json()) as { licenseCode: string }
      codes.push(licenseCode)
      if (licenseCode !== 'AK-PRO-ABCD-7Q2M') {
        return HttpResponse.json(
          { type: 'https://airkino.test/problems/invalid-license-code', status: 422, detail: 'No license' },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        )
      }
      current = pro
      return HttpResponse.json({ configured: true, license: { edition: 'pro' } })
    }),
  )
  return codes
}

describe('Admin › License', () => {
  it('shows Community usage against each limit beside what Pro unlocks, and activates a code at once [spec: editions/license-page]', async () => {
    const codes = serveEdition(editionSummary({ used: full, proPurchaseUrl: 'https://buy.test/pro' }))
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
    expect(screen.getByRole('heading', { name: 'In both editions' })).toBeInTheDocument()
    expect(screen.getByText('Play while downloading')).toBeInTheDocument()

    // A wrong code is refused with the reason; the right one unlocks Pro with no redeploy.
    fireEvent.click(within(offer).getByRole('button', { name: 'Already bought it? Enter your license code' }))
    const input = within(offer).getByRole('textbox', { name: 'License code' })
    fireEvent.change(input, { target: { value: 'AK-PRO-NOPE-0000' } })
    fireEvent.click(within(offer).getByRole('button', { name: 'Activate' }))
    expect(await within(offer).findByRole('alert')).toHaveTextContent('This license code is not valid')

    fireEvent.change(input, { target: { value: ' AK-PRO-ABCD-7Q2M ' } })
    fireEvent.click(within(offer).getByRole('button', { name: 'Activate' }))
    await screen.findByRole('button', { name: 'Sync now' })
    expect(screen.getByText('AK-PRO-••••-7Q2M')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Community' })).not.toBeInTheDocument()
    expect(codes).toEqual(['AK-PRO-NOPE-0000', 'AK-PRO-ABCD-7Q2M'])
  })

  it('shows the license details and usage without limits on Pro [spec: editions/license-page]', async () => {
    serveEdition(pro)
    renderApp('/admin/license')
    const card = await screen.findByRole('region', { name: 'Airkino Pro' })
    expect(within(card).getByText('saltbo')).toBeInTheDocument()
    expect(within(card).getByText('December 2, 2026')).toBeInTheDocument()
    expect(within(card).getByText(/Hosted download included until December 2, 2027/u)).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Sync now' })).toBeInTheDocument()
    expect(screen.queryByText('1 / 1')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Community' })).not.toBeInTheDocument()
  })

  it('cannot take a code when no Charter is configured', async () => {
    serveEdition(editionSummary({ licensing: false }))
    renderApp('/admin/license')
    expect(
      await screen.findByText('This instance is not connected to the licensing service', { exact: false }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'License code' })).not.toBeInTheDocument()
  })
})
