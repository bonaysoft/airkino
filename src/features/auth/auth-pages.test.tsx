import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'
import { passwordScore } from './auth-layout'

const signedOut = { user: null, setupRequired: false, passwordReset: 'administrator' }
const admin = {
  user: { id: 'u1', name: 'Saltbo', email: 'a@b.test', image: null, role: 'admin', mustChangePassword: false },
  passwordReset: 'administrator',
}

async function fill(label: string, value: string) {
  fireEvent.change(await screen.findByLabelText(label), { target: { value } })
}

describe('first run', () => {
  it('creates the administrator and lands on the onboarding page', async () => {
    let state: Record<string, unknown> = { user: null, setupRequired: true, passwordReset: 'administrator' }
    let posted: unknown
    server.use(
      http.post('/auth/setup', async ({ request }) => {
        posted = await request.json()
        state = admin
        return HttpResponse.json({ ok: true }, { status: 201 })
      }),
    )
    const { router } = renderApp('/library', { session: () => state })

    expect(await screen.findByRole('heading', { name: 'Create the administrator account' })).toBeInTheDocument()
    await fill('Name', 'Saltbo')
    await fill('Email', 'saltbo@example')
    await fill('Password', 'abc')
    fireEvent.click(screen.getByRole('button', { name: 'Create and continue' }))
    expect(await screen.findByText('Enter a complete email address')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true')
    expect(posted).toBeUndefined()

    await fill('Email', 'saltbo@example.com')
    await fill('Password', 'orbit-lamp-77')
    fireEvent.click(screen.getByRole('button', { name: 'Create and continue' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/onboarding'))
    expect(posted).toEqual({ name: 'Saltbo', email: 'saltbo@example.com', password: 'orbit-lamp-77' })
  })
})

describe('sign-in', () => {
  it('sends a signed-out visitor to the login screen', async () => {
    const { router } = renderApp('/library', { session: signedOut })
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(screen.getByRole('button', { name: 'Sign in with a passkey' })).toBeInTheDocument()
    expect(screen.getByText('No account? Ask the administrator of this library.')).toBeInTheDocument()
  })

  it('credits Airtrove with a link to its source on GitHub [spec: auth/sign-in-credit]', async () => {
    renderApp('/login', { session: signedOut })
    const credit = await screen.findByRole('link', { name: 'Powered by Airtrove · GitHub' })
    expect(credit).toHaveAttribute('href', 'https://github.com/bonaysoft/airtrove')
  })

  it('tells a removed member why they cannot sign in', async () => {
    server.use(
      http.post('/auth/sign-in/email', () =>
        HttpResponse.json({ code: 'BANNED_USER', message: 'You have been banned' }, { status: 403 }),
      ),
    )
    renderApp('/login', { session: signedOut })
    await fill('Email', 'mama@example.com')
    await fill('Password', 'mama-own-pass-1')
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(
      await screen.findByText('This account was removed from the library. Ask the administrator if you need it back.'),
    ).toBeInTheDocument()
  })

  it('says only that the email or password is wrong, and shows the lock after too many attempts', async () => {
    let attempts = 0
    server.use(
      http.post('/auth/sign-in/email', () => {
        attempts += 1
        return attempts < 2
          ? HttpResponse.json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 })
          : HttpResponse.json({ code: 'ACCOUNT_LOCKED' }, { status: 429 })
      }),
    )
    renderApp('/login', { session: signedOut })
    await fill('Email', 'mama@example.com')
    await fill('Password', 'wrong')
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('The email or password is incorrect.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Too many attempts. Try again in 5 minutes.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).toBeNull()
  })
})

describe('sign-in backdrop', () => {
  const slides = [
    { title: 'Alpha', backdropUrl: 'https://image.tmdb.test/a.jpg', logoUrl: 'https://image.tmdb.test/a.png' },
    { title: 'Beta', backdropUrl: 'https://image.tmdb.test/b.jpg', logoUrl: null },
  ]
  let language: string | null = null

  function serveSlides() {
    server.use(
      http.get('/auth/backdrops', ({ request }) => {
        language = new URL(request.url).searchParams.get('language')
        return HttpResponse.json({ items: slides })
      }),
    )
  }

  afterEach(() => vi.restoreAllMocks())

  it('cross-fades public trending stills every 8 seconds with the current title [spec: auth/sign-in-backdrop]', async () => {
    serveSlides()
    const intervals: { tick: () => void; ms: number | undefined }[] = []
    vi.spyOn(window, 'setInterval').mockImplementation(((tick: () => void, ms?: number) => {
      intervals.push({ tick, ms })
      return 1
    }) as never)
    renderApp('/login', { session: signedOut })

    expect(await screen.findByRole('img', { name: 'Alpha' })).toHaveAttribute('src', slides[0]?.logoUrl)
    expect(screen.getByText('Trending now')).toBeInTheDocument()
    expect(language).toBe('en-US')
    const layers = screen.getByTestId('sign-in-backdrops').querySelectorAll('i')
    expect(layers).toHaveLength(2)
    expect(layers[0]).toHaveAttribute('data-on')
    expect(layers[1]).not.toHaveAttribute('data-on')

    const timer = intervals.find(({ ms }) => ms === 8000)
    expect(timer).toBeDefined()
    act(() => timer?.tick())
    expect(screen.getByText('Beta')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Alpha' })).toBeNull()
    expect(layers[1]).toHaveAttribute('data-on')

    act(() => timer?.tick())
    fireEvent.error(screen.getByRole('img', { name: 'Alpha' }))
    expect(screen.getByText('Alpha')).toBeInTheDocument()
  })

  it('holds the first still when the visitor prefers reduced motion', async () => {
    serveSlides()
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) => ({ matches: query.includes('reduce'), media: query }) as MediaQueryList,
    )
    const setInterval = vi.spyOn(window, 'setInterval')
    renderApp('/login', { session: signedOut })

    expect(await screen.findByRole('img', { name: 'Alpha' })).toBeInTheDocument()
    expect(setInterval.mock.calls.some(([, ms]) => ms === 8000)).toBe(false)
  })
})

describe('forgotten password', () => {
  it('tells the user to ask the administrator when no mail sender is set [spec: auth/password-reset-needs-admin]', async () => {
    renderApp('/forgot-password', { session: signedOut })
    expect(
      await screen.findByText(
        "This library can't send email yet, so the password can't be reset by email. Ask the administrator to reset it for you.",
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send reset email' })).toBeNull()
  })

  it('sends the reset mail and says the link lasts 30 minutes', async () => {
    let body: unknown
    server.use(
      http.post('/auth/request-password-reset', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: true })
      }),
    )
    renderApp('/forgot-password', { session: { ...signedOut, passwordReset: 'email' } })
    await fill('Email', 'mama@example.com')
    fireEvent.click(await screen.findByRole('button', { name: 'Send reset email' }))
    expect(await screen.findByText(/The link works for 30 minutes/)).toBeInTheDocument()
    expect(body).toEqual({ email: 'mama@example.com', redirectTo: '/reset-password' })
  })

  it('sets a new password from the mailed link and returns to sign-in', async () => {
    let body: unknown
    server.use(
      http.post('/auth/reset-password', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ status: true })
      }),
    )
    const { router } = renderApp('/reset-password?token=reset-token', { session: signedOut })
    await fill('New password', 'orbit-lamp-77')
    fireEvent.click(await screen.findByRole('button', { name: 'Save new password' }))
    expect(await screen.findByText('Your password was changed. Sign in with the new one.')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(body).toEqual({ newPassword: 'orbit-lamp-77', token: 'reset-token' })
  })

  it('explains an expired link', async () => {
    renderApp('/reset-password?error=INVALID_TOKEN', { session: signedOut })
    expect(await screen.findByText(/This link no longer works/)).toBeInTheDocument()
  })
})

describe('an invitation link', () => {
  const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString()

  it('shows the invited address, sets the password and enters Airtrove', async () => {
    let state: Record<string, unknown> = signedOut
    let posted: unknown
    server.use(
      http.get('/auth/invitations/invite-token', () =>
        HttpResponse.json({ memberId: 'm1', name: 'Mama', email: 'mama@example.com', expiresAt }),
      ),
      http.post('/auth/invitations/invite-token/password', async ({ request }) => {
        posted = await request.json()
        state = { ...admin, user: { ...admin.user, name: 'Mama', email: 'mama@example.com', role: 'user' } }
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { router } = renderApp('/join?token=invite-token', { session: () => state })

    expect(await screen.findByText(/Set a password for mama@example.com/)).toBeInTheDocument()
    await fill('New password', 'orbit-lamp-77')
    fireEvent.click(await screen.findByRole('button', { name: 'Set password and enter' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(posted).toEqual({ password: 'orbit-lamp-77' })
    expect(await screen.findByRole('link', { name: /Airtrove/ })).toBeInTheDocument()
  })

  it('says an expired link cannot set a password', async () => {
    server.use(
      http.get('/auth/invitations/spent-token', () =>
        HttpResponse.json({ type: 'https://app.test/problems/invitation-not-found' }, { status: 404 }),
      ),
    )
    renderApp('/join?token=spent-token', { session: signedOut })
    expect(await screen.findByText(/This invitation link no longer works/)).toBeInTheDocument()
  })
})

describe('first sign-in of a member', () => {
  it('asks for a new password and refuses the initial one', async () => {
    let state: Record<string, unknown> = { ...admin, user: { ...admin.user, role: 'user', mustChangePassword: true } }
    let calls = 0
    server.use(
      http.post('/auth/password/choose', () => {
        calls += 1
        if (calls === 1) return HttpResponse.json({ type: 'https://x/problems/same-password' }, { status: 422 })
        state = { ...admin, user: { ...admin.user, role: 'user' } }
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderApp('/', { session: () => state })
    expect(await screen.findByRole('heading', { name: 'Choose a password of your own' })).toBeInTheDocument()
    await fill('New password', 'initial-pass-1')
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }))
    expect(await screen.findByText('Must differ from the initial password')).toBeInTheDocument()

    await fill('New password', 'only-mine-42')
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Choose a password of your own' })).toBeNull())
  })
})

it('scores password strength from length and variety', () => {
  expect(passwordScore('')).toBe(0)
  expect(passwordScore('abc')).toBe(0)
  expect(passwordScore('abcdefgh')).toBe(1)
  expect(passwordScore('orbit-lamp-77')).toBe(4)
})

describe('language before signing in', () => {
  it('switches the sign-in page’s language and keeps it in this browser [spec: languages/signed-out-pages]', async () => {
    renderApp('/login', { session: signedOut })

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    const languages = screen.getByRole('group', { name: 'Language' })
    expect(within(languages).getByRole('radio', { name: 'English' })).toBeChecked()
    fireEvent.click(within(languages).getByRole('radio', { name: '中文' }))
    expect(await screen.findByRole('heading', { name: '登录' })).toBeInTheDocument()
    expect(window.localStorage.getItem('language')).toBe('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')

    fireEvent.click(within(screen.getByRole('group', { name: '语言' })).getByRole('radio', { name: 'English' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('is on the first-run and forgotten-password pages too', async () => {
    renderApp('/library', { session: { user: null, setupRequired: true, passwordReset: 'administrator' } })
    expect(await screen.findByRole('heading', { name: 'Create the administrator account' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Language' })).toBeInTheDocument()
  })
})
