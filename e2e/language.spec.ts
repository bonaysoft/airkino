import { type Browser, expect, type Page, test } from '@playwright/test'
import { E2E_ADMIN, signIn } from './support/auth'

/** A fresh browser, as on another device, whose language is `locale`. */
async function device(browser: Browser, locale: string): Promise<Page> {
  const context = await browser.newContext({ locale })
  return context.newPage()
}

test('a Chinese browser opens Airkino in Chinese and any other browser in English [spec: settings/interface-language-browser]', async ({
  browser,
}) => {
  for (const [locale, language, label] of [
    ['zh-TW', 'zh-CN', '中文'],
    ['zh-CN', 'zh-CN', '中文'],
    ['ja-JP', 'en-US', 'English'],
    ['en-US', 'en-US', 'English'],
  ] as const) {
    const page = await device(browser, locale)
    // The sign-in page, or first-run setup on a fresh instance: either way signed out.
    await page.goto('/login')
    await expect(page.locator('fieldset').getByRole('radio', { name: label })).toBeChecked()
    expect(await page.evaluate(() => document.documentElement.lang)).toBe(language)
    await page.context().close()
  }
})

test('the interface language picked in Settings follows the account to another device [spec: settings/interface-language-account]', async ({
  page,
  browser,
}) => {
  await signIn(page)
  await page.goto('/settings')
  const group = page.getByRole('group', { name: 'Interface language' })
  await group.getByText('中文', { exact: true }).click()
  await expect(page.getByRole('group', { name: '界面语言' })).toBeVisible()

  const phone = await device(browser, 'en-US')
  try {
    await phone.goto('/login')
    // Signed out, the English browser decides; the login page can switch on its own.
    await expect(phone.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
    await phone.getByLabel('Email').fill(E2E_ADMIN.email)
    await phone.getByLabel('Password', { exact: true }).fill(E2E_ADMIN.password)
    await phone.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(phone).not.toHaveURL(/\/login/)
    await phone.goto('/settings')
    await expect(phone.getByRole('group', { name: '界面语言' }).getByRole('radio', { name: '中文' })).toBeChecked()
    expect(await phone.evaluate(() => document.documentElement.lang)).toBe('zh-CN')
  } finally {
    await phone.context().close()
    // The other specs read Airkino in English.
    const reset = await page.request.put('/api/me/interface-language', { data: { language: 'en-US' } })
    expect(reset.ok()).toBe(true)
  }
})
