import type { InstanceSettings, InstanceSettingsPatch } from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const defaults: InstanceSettings = {
  site: { origin: 'https://first.airkino.test', source: 'setting' },
  mail: { available: true, from: null },
  trakt: { clientId: null, configured: false },
  musicAutoTagging: false,
  stremioLiveStreamLimit: 2,
}

function serveSettings(initial: InstanceSettings) {
  let current = initial
  const patches: InstanceSettingsPatch[] = []
  server.use(
    http.get('/api/instance-settings', () => HttpResponse.json(current)),
    http.patch('/api/instance-settings', async ({ request }) => {
      const patch = (await request.json()) as InstanceSettingsPatch
      patches.push(patch)
      if (patch.siteOrigin && !patch.siteOrigin.startsWith('https://')) {
        return HttpResponse.json(
          { type: 'https://airkino.test/problems/invalid-instance-setting', status: 422, detail: 'Not HTTPS' },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
        )
      }
      current = {
        ...current,
        ...(patch.siteOrigin ? { site: { origin: patch.siteOrigin, source: 'setting' as const } } : {}),
        ...(patch.mailFrom !== undefined ? { mail: { ...current.mail, from: patch.mailFrom } } : {}),
        ...(patch.trakt !== undefined
          ? { trakt: { clientId: patch.trakt?.clientId ?? null, configured: Boolean(patch.trakt) } }
          : {}),
        ...(patch.musicAutoTagging !== undefined ? { musicAutoTagging: patch.musicAutoTagging } : {}),
        ...(patch.stremioLiveStreamLimit ? { stremioLiveStreamLimit: patch.stremioLiveStreamLimit } : {}),
      }
      return HttpResponse.json(current)
    }),
  )
  return patches
}

function section(name: string) {
  return screen.getByRole('heading', { name }).closest('section') as HTMLElement
}

describe('Admin › Instance', () => {
  it('saves the site address, the mail sender, the Trakt app, music tags and the Stremio limit [spec: admin/instance-settings-page]', async () => {
    const patches = serveSettings(defaults)
    renderApp('/admin/instance')

    const origin = await screen.findByLabelText('Site address')
    expect(origin).toHaveValue('https://first.airkino.test')
    expect(screen.getByText(/existing passkeys stop working/)).toBeInTheDocument()
    fireEvent.change(origin, { target: { value: 'http://media.airkino.test' } })
    fireEvent.click(within(section('Site address')).getByRole('button', { name: 'Save' }))
    expect(await within(section('Site address')).findByRole('alert')).toHaveTextContent('Enter an HTTPS address')
    fireEvent.change(origin, { target: { value: 'https://media.airkino.test' } })
    fireEvent.click(within(section('Site address')).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(patches.at(-1)).toEqual({ siteOrigin: 'https://media.airkino.test' }))

    fireEvent.change(screen.getByLabelText('Sender address'), { target: { value: 'no-reply@airkino.test' } })
    fireEvent.click(within(section('Mail')).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(patches.at(-1)).toEqual({ mailFrom: 'no-reply@airkino.test' }))

    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'trakt-client' } })
    fireEvent.click(within(section('Trakt')).getByRole('button', { name: 'Save' }))
    expect(await within(section('Trakt')).findByRole('alert')).toHaveTextContent('Both the Client ID')
    fireEvent.change(screen.getByLabelText('Client Secret'), { target: { value: 'trakt-secret' } })
    fireEvent.click(within(section('Trakt')).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(patches.at(-1)).toEqual({ trakt: { clientId: 'trakt-client', clientSecret: 'trakt-secret' } }),
    )
    expect(await screen.findByPlaceholderText('Saved; leave empty to keep it')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('switch', { name: 'Complete music tags automatically' }))
    await waitFor(() => expect(patches.at(-1)).toEqual({ musicAutoTagging: true }))

    fireEvent.change(screen.getByLabelText('Streams one member can download at once'), { target: { value: '4' } })
    fireEvent.click(within(section('Stremio')).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(patches.at(-1)).toEqual({ stremioLiveStreamLimit: 4 }))
  })

  it('shows an origin the environment sets as read-only, and says when mail cannot be sent', async () => {
    serveSettings({
      ...defaults,
      site: { origin: 'https://airkino.test', source: 'environment' },
      mail: { available: false, from: null },
    })
    renderApp('/admin/instance')

    const origin = await screen.findByLabelText('Site address')
    expect(origin).toHaveAttribute('readonly')
    expect(within(section('Site address')).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    expect(screen.getByText(/PUBLIC_APP_ORIGIN/)).toBeInTheDocument()
    expect(screen.getByText(/no Cloudflare Email Service binding/)).toBeInTheDocument()
  })
})
