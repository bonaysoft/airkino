import { ensurePro } from './support/pro'
import { expect, test } from './support/test'

const MEMBER = { name: 'Mama', email: 'mama@e2e.test', password: 'mama-own-password' }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('language', 'en-US'))
})

test('an invited person follows the mailed link in the browser and lands in Airtrove [spec: users/invite-sign-in]', async ({
  page,
  context,
  stack,
}) => {
  await page.goto('/admin/users')
  await ensurePro(page, stack.cloud)

  await page.getByRole('button', { name: 'Add member' }).click()
  const invite = page.getByRole('dialog')
  await invite.getByRole('button', { name: /Email an invite/ }).click()
  await invite.getByLabel('Name').fill(MEMBER.name)
  await invite.getByLabel('Email').fill(MEMBER.email)
  await invite.getByRole('button', { name: 'Send invite' }).click()

  await expect(invite.getByText(`Invitation sent to ${MEMBER.name}`)).toBeVisible()
  await expect(invite.getByText(MEMBER.email)).toBeVisible()
  const link = await invite.getByText(/\/join\?token=/).innerText()
  await invite.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('Waiting for them to set a password')).toBeVisible()

  const browser = context.browser()
  const guest = await browser?.newContext({ storageState: { cookies: [], origins: [] } })
  if (!guest) throw new Error('The browser offers no second context')
  try {
    await guest.addInitScript(() => window.localStorage.setItem('language', 'en-US'))
    const joined = await guest.newPage()
    await joined.goto(link)
    await expect(joined.getByText(`Set a password for ${MEMBER.email}`)).toBeVisible()
    await joined.getByLabel('New password').fill(MEMBER.password)
    await joined.getByRole('button', { name: 'Set password and enter' }).click()

    await expect(joined).toHaveURL((url) => url.pathname === '/')
    const session = (await (await joined.request.get('/auth/session')).json()) as {
      user: { email: string; role: string; mustChangePassword: boolean }
    }
    expect(session.user).toMatchObject({ email: MEMBER.email, role: 'user', mustChangePassword: false })

    await expect(joined.getByRole('button', { name: MEMBER.name })).toBeVisible()
    const token = new URL(link).searchParams.get('token') as string
    const spent = await joined.request.get(`/auth/invitations/${encodeURIComponent(token)}`)
    expect(spent.status()).toBe(404)

    await page.goto('/admin/users')
    await expect(page.getByText('Waiting for them to set a password')).toHaveCount(0)
  } finally {
    await guest.close()
  }
})
