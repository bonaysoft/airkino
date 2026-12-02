import { expect, type Page } from '@playwright/test'

/** The administrator every spec signs in as; the first spec to run on a fresh store creates it. */
export const E2E_ADMIN = { name: 'E2E Admin', email: 'admin@e2e.test', password: 'e2e-admin-password' }

/** The app origin, which account requests that change state must come from. */
export const APP_ORIGIN = `http://localhost:${process.env.E2E_APP_PORT}`

/** Signs the page in as the e2e administrator, creating it when the instance is still fresh. */
export async function signIn(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('airkino.language', 'en-US'))
  const session = await (await page.request.get('/auth/session')).json()
  if (session.setupRequired) {
    const created = await page.request.post('/auth/setup', { data: E2E_ADMIN, headers: { origin: APP_ORIGIN } })
    expect(created.status()).toBe(201)
    await page.goto('/')
    await expect(page).not.toHaveURL(/\/login/)
    return
  }
  await page.goto('/login')
  await page.getByLabel('Email').fill(E2E_ADMIN.email)
  await page.getByLabel('Password', { exact: true }).fill(E2E_ADMIN.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
}
