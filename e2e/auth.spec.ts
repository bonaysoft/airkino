import { expect, type Page, test } from '@playwright/test'
import { E2E_ADMIN } from './support/auth'

// This file sorts first, so it meets the instance fresh: no account exists until it creates one.
const MEMBER = { name: 'Mama', email: 'mama@e2e.test', password: 'mama-own-password' }

async function signOut(page: Page, name: string) {
  await page.getByRole('button', { name }).first().click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/login')
}

async function signInWithPassword(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

test('a fresh instance creates its administrator, who signs in with a passkey and adds a member [spec: auth/first-run-setup, auth/session-persists, auth/sign-in-passkey, auth/sign-out, auth/login-redirect, auth/add-member, auth/sign-in-password]', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => window.localStorage.setItem('airkino.language', 'en-US'))
  const authenticator = await context.newCDPSession(page)
  await authenticator.send('WebAuthn.enable')
  await authenticator.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })

  // First run: the instance opens on creating the administrator, then lands on the admin overview.
  await page.goto('/library')
  await expect(page.getByRole('heading', { name: 'Create the administrator account' })).toBeVisible()
  await page.getByLabel('Name').fill(E2E_ADMIN.name)
  await page.getByLabel('Email').fill(E2E_ADMIN.email)
  await page.getByLabel('Password', { exact: true }).fill(E2E_ADMIN.password)
  await page.getByRole('button', { name: 'Create and continue' }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/admin')
  await expect(
    page.getByRole('figure', { name: 'System architecture' }).getByRole('link', { name: /Users/ }),
  ).toBeVisible()
  const sessionCookie = (await context.cookies()).find((cookie) => cookie.name === '__Secure-airkino.session_token')
  expect(sessionCookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' })

  await page.reload()
  await expect(page).toHaveURL((url) => url.pathname === '/admin')
  await expect(
    page.getByRole('figure', { name: 'System architecture' }).getByRole('link', { name: /Users/ }),
  ).toBeVisible()

  // Settings › Account: add a passkey.
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByText('Passkey added')).toBeVisible()
  await expect(page.getByText(/^Added \d{4}-\d{2}-\d{2}$/)).toBeVisible()

  await signOut(page, E2E_ADMIN.name)
  await page.goto('/library')
  await expect(page).toHaveURL((url) => url.pathname === '/login')

  await signInWithPassword(page, E2E_ADMIN.email, 'not-the-password')
  await expect(page.getByText('The email or password is incorrect.')).toBeVisible()

  await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
  await expect(page).toHaveURL((url) => url.pathname === '/films/saved')

  // The administrator adds a member with an initial password.
  await page.goto('/admin/users')
  await page.getByRole('button', { name: 'Add member' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(MEMBER.name)
  await dialog.getByLabel('Email').fill(MEMBER.email)
  const initialPassword = await dialog.getByLabel('Initial password').inputValue()
  await dialog.getByRole('button', { name: 'Create account' }).click()
  await expect(dialog.getByText(`${MEMBER.name} added`)).toBeVisible()
  await expect(dialog.getByText(/\/login$/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText(/Waiting for first sign-in/)).toBeVisible()
  // Their details hold the approval policy, quotas and role.
  await page
    .getByRole('region', { name: 'Users' })
    .getByRole('button', { name: new RegExp(MEMBER.name) })
    .click()
  const details = page.getByRole('complementary', { name: MEMBER.name })
  // A new member's requests are approved automatically until the administrator says otherwise.
  await expect(details.getByRole('switch', { name: 'Auto-approve' })).toHaveAttribute('aria-checked', 'true')
  await expect(details.getByText('Weekly quota')).toBeVisible()
  await expect(details.getByRole('button', { name: 'Administrator' })).toBeVisible()

  // The member's first sign-in requires a password of their own, not the initial one.
  await signOut(page, E2E_ADMIN.name)
  await signInWithPassword(page, MEMBER.email, initialPassword)
  await expect(page.getByRole('heading', { name: 'Choose a password of your own' })).toBeVisible()
  await page.getByLabel('New password').fill(initialPassword)
  await page.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page.getByText('Must differ from the initial password')).toBeVisible()
  await page.getByLabel('New password').fill(MEMBER.password)
  await page.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page.getByRole('heading', { name: 'Choose a password of your own' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Users' })).toHaveCount(0)

  // And signs in with it from then on.
  await signOut(page, MEMBER.name)
  await signInWithPassword(page, MEMBER.email, MEMBER.password)
  await expect(page).not.toHaveURL(/\/login/)
  await expect(page.getByRole('button', { name: MEMBER.name }).first()).toBeVisible()
})
