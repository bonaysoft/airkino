import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { type Browser, expect, type Page, test } from '@playwright/test'
import { APP_ORIGIN, signIn } from './support/auth'

// The administrator's music sources, next to the indexers. A real NetEase sign-in needs a person
// to scan a QR code, so the signed-in source is written to the local D1 as the sign-in would save
// it; everything after that runs through the app. A member's synced playlist is seeded the same way.

const SCREENSHOTS = process.env.E2E_SCREENSHOTS ?? 'test-results/music-sources'
const MEMBER = { name: 'Source Member', email: 'source-member@e2e.test', password: 'source-member-password' }
const SOURCE_ID = '0190a5e0-0000-7000-8000-00000000e2e1'

function d1(sql: string) {
  const result = spawnSync(
    'pnpm',
    [
      'exec',
      'wrangler',
      'd1',
      'execute',
      'airkino',
      '--local',
      '--persist-to',
      String(process.env.E2E_PERSIST),
      '--command',
      sql,
    ],
    { encoding: 'utf8' },
  )
  expect(result.status, result.stderr).toBe(0)
}

async function shot(page: Page, name: string, fullPage = true) {
  mkdirSync(SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: `${SCREENSHOTS}/${name}.png`, fullPage })
}

async function memberPage(browser: Browser, admin: Page): Promise<Page> {
  const created = await admin.request.post('/auth/admin/create-user', {
    headers: { origin: APP_ORIGIN },
    data: { ...MEMBER, role: 'user' },
  })
  expect([200, 400, 422]).toContain(created.status())
  const context = await browser.newContext()
  await context.addInitScript(() => window.localStorage.setItem('airkino.language', 'en-US'))
  const page = await context.newPage()
  const signedIn = await page.request.post('/auth/sign-in/email', {
    headers: { origin: APP_ORIGIN },
    data: { email: MEMBER.email, password: MEMBER.password },
  })
  expect(signedIn.status(), await signedIn.text()).toBe(200)
  // A new member chooses a password of their own on first sign-in.
  await page.request.post('/auth/password/choose', {
    headers: { origin: APP_ORIGIN },
    data: { password: `${MEMBER.password}-own` },
  })
  MEMBER.password = `${MEMBER.password}-own`
  return page
}

test('an administrator keeps the instance music source next to the indexers, and a member cannot [spec: music/sources-admin]', async ({
  page,
  browser,
}) => {
  await signIn(page)
  await page.goto('/admin/indexers?tab=sources')
  await expect(page.getByText('No music sources yet')).toBeVisible()
  await expect(page.getByText(/Add a music service's paid account and the songs/)).toHaveCount(0)
  await expect(page.getByText(/One paid account signed in here fetches songs/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Add music source' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /Netease Cloud Music/ }).click()
  await expect(dialog.getByRole('button', { name: 'Generate login QR code' })).toBeVisible()
  await shot(page, 'sources-sign-in-en')
  await page.keyboard.press('Escape')

  // What a finished NetEase sign-in saves.
  const now = Date.now()
  d1(
    `INSERT INTO music_sources (id, platform, external_account_id, display_name, credentials_encrypted, status, is_enabled, priority, health_checked_at, created_at, updated_at) VALUES ('${SOURCE_ID}', 'netease', '7', 'Household VIP', 'v1.e2e.sealed', 'connected', 1, 1, ${now}, ${now}, ${now})`,
  )
  await page.reload()
  const row = page.getByRole('region', { name: 'Netease Cloud Music' })
  await expect(row.getByText('Household VIP')).toBeVisible()
  await expect(row.getByText('Working')).toBeVisible()
  await expect(row.getByLabel('Priority')).toHaveValue('1')
  const enabled = row.getByRole('switch', { name: 'Use Netease Cloud Music' })
  await expect(enabled).toBeChecked()
  await shot(page, 'sources-list-en')

  await enabled.click()
  await expect(enabled).not.toBeChecked()
  await row.getByLabel('Priority').fill('2')
  await row.getByLabel('Priority').press('Enter')
  await expect
    .poll(async () => (await (await page.request.get('/api/music-sources')).json()).items[0])
    .toMatchObject({ enabled: false, priority: 2 })
  await enabled.click()
  await expect(enabled).toBeChecked()

  // Its sign-in stops working: the row says so and offers to sign in again.
  d1(`UPDATE music_sources SET status = 'reauth_required' WHERE id = '${SOURCE_ID}'`)
  await page.reload()
  await expect(row.getByText(/The sign-in expired/)).toBeVisible()
  await expect(row.getByRole('button', { name: 'Sign in again' })).toBeVisible()
  await shot(page, 'sources-reauth-en')

  // The same page in Chinese: the account's interface language, then back.
  const language = (value: string) =>
    page.request.put('/api/me/interface-language', { headers: { origin: APP_ORIGIN }, data: { language: value } })
  expect((await language('zh-CN')).ok()).toBe(true)
  await page.evaluate(() => window.localStorage.setItem('airkino.language', 'zh-CN'))
  await page.reload()
  await expect(page.getByText('Household VIP')).toBeVisible()
  await expect(page.getByText(/一个付费账号会为本实例的所有成员获取歌曲/)).toHaveCount(0)
  await expect(page.getByText(/添加一个音乐服务的付费账号后/)).toHaveCount(0)
  await shot(page, 'sources-list-zh')
  expect((await language('en-US')).ok()).toBe(true)
  await page.evaluate(() => window.localStorage.setItem('airkino.language', 'en-US'))

  // A member who is not an administrator sees no such page and is refused by the API.
  const member = await memberPage(browser, page)
  expect((await member.request.get('/api/music-sources')).status()).toBe(403)
  expect(
    (
      await member.request.patch(`/api/music-sources/${SOURCE_ID}`, {
        headers: { 'Content-Type': 'application/merge-patch+json', origin: APP_ORIGIN },
        data: { enabled: false },
      })
    ).status(),
  ).toBe(403)
  await member.goto('/admin/indexers?tab=sources')
  await expect(member.getByText('Household VIP')).toHaveCount(0)
  await member.context().close()

  // Remove the source.
  await page.reload()
  await row.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText('No music sources yet')).toBeVisible()
})

test('a member downloading a playlist song without a music source is told the administrator has not set one up [spec: music/playlist-song-download-source]', async ({
  page,
  browser,
}) => {
  await signIn(page)
  const member = await memberPage(browser, page)
  const userId = (await (await member.request.get('/auth/session')).json()).user.id as string
  const at = Date.now()
  // A synced NetEase playlist: the member's list, its subscription to the service's playlist, and the service's song
  // as a virtual item matched to MusicBrainz. The member's own sign-in is never used to fetch audio.
  d1(
    [
      `INSERT INTO connectors (id, user_id, kind, external_account_id, display_name, credentials_encrypted, status, enabled, playlists, created_at, updated_at) VALUES ('e2e-member-netease', '${userId}', 'netease', '42', 'Member', 'v1.member-cookies', 'connected', 1, '[{"id":"6f1c2b8e-3d4a-4f5b-9c6d-7e8f9a0b1c2d","externalId":"p1","title":"Running","description":null,"coverUrl":null,"ownerName":null,"trackCount":1,"remoteUpdatedAt":null}]', '${new Date(at).toISOString()}', '${new Date(at).toISOString()}')`,
      `INSERT INTO jf_custom_lists (id, kind, owner_user_id, name, source, details, created_at, updated_at) VALUES ('e2e-playlist', 'Playlist', '${userId}', 'Running', 'manual', '{}', ${at}, ${at})`,
      `INSERT INTO subscriptions (id, user_id, source, source_key, connector_id, list_id, action, title, checked_at, created_at, updated_at) VALUES ('e2e-playlist-subscription', '${userId}', 'playlist', 'netease:p1', 'e2e-member-netease', 'e2e-playlist', 'mark', 'Running', ${at}, ${at}, ${at})`,
      `INSERT INTO jf_media_items (id, type, title, sort_title, details, created_at, updated_at) VALUES ('e2e-track', 'Audio', 'Paranoid Android', 'paranoid android', '{"creators":["Radiohead"]}', ${at}, ${at})`,
      `INSERT INTO jf_media_item_external_ids (id, item_id, provider, external_id, created_at, updated_at) VALUES ('e2e-track-netease', 'e2e-track', 'netease-track', '1', ${at}, ${at})`,
      `INSERT INTO song_matches (id, item_id, recording_key, album_key, checked_at, created_at, updated_at) VALUES ('e2e-track-match', 'e2e-track', 'musicbrainz:recording:8a8bd0f5-0a65-4b3c-a2a1-1b1e5f7d1a01', 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433', ${at}, ${at}, ${at})`,
      `INSERT INTO jf_custom_list_items (id, list_id, item_id, position, created_at, updated_at) VALUES ('e2e-playlist-entry', 'e2e-playlist', 'e2e-track', 0, ${at}, ${at})`,
    ].join('; '),
  )

  await member.goto('/library/music/playlists/e2e-playlist')
  await member.getByRole('button', { name: 'Download locally' }).click()
  await expect(
    member.getByText("The administrator hasn't set up a music source for this service yet, so it can't be downloaded."),
  ).toBeVisible()
  await expect(member.locator('[data-sonner-toast][data-mounted="true"]')).toBeInViewport({ ratio: 1 })
  await shot(member, 'playlist-download-no-source-en', false)
  await member.context().close()
})
