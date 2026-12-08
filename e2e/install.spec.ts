import { expect, test } from './support/test'

interface ManifestIcon {
  src: string
  sizes: string
  type: string
  purpose?: string
}

interface Manifest {
  name?: string
  short_name?: string
  start_url?: string
  display?: string
  prefer_related_applications?: boolean
  icons?: ManifestIcon[]
}

const OPENS_AS_AN_APP = ['fullscreen', 'standalone', 'minimal-ui', 'window-controls-overlay']

function pngSize(body: Buffer) {
  expect(body.subarray(0, 8).toString('hex'), 'the icon is a PNG').toBe('89504e470d0a1a0a')
  return { width: body.readUInt32BE(16), height: body.readUInt32BE(20) }
}

test('A browser is told enough to install Airtrove as an app [spec: install/browser-can-install]', async ({ page }) => {
  await page.goto('/')
  const manifestLink = page.locator('link[rel=manifest]')
  await expect(manifestLink, 'the page links its manifest').toHaveCount(1)
  const href = await manifestLink.getAttribute('href')
  expect(href).toBe('/manifest.webmanifest')

  const response = await page.request.get(String(href))
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('manifest')
  const manifest = (await response.json()) as Manifest

  expect(manifest.name ?? manifest.short_name, 'the app has a name').toBeTruthy()
  expect(manifest.start_url, 'the app says where it starts').toBe('/')
  expect(OPENS_AS_AN_APP, 'the app opens as an app of its own').toContain(manifest.display)
  expect(manifest.prefer_related_applications, 'the app prefers itself to a store app').not.toBe(true)

  const icons = manifest.icons ?? []
  for (const size of ['192x192', '512x512']) {
    const icon = icons.find((candidate) => candidate.sizes === size && candidate.purpose !== 'maskable')
    expect(icon, `an icon of ${size} for the home screen`).toBeDefined()
    const loaded = await page.request.get(String(icon?.src))
    expect(loaded.status(), `${icon?.src} loads`).toBe(200)
    const [width, height] = size.split('x').map(Number)
    expect(pngSize(await loaded.body()), `${icon?.src} is ${size}`).toEqual({ width, height })
  }

  await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveAttribute('content', 'yes')
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2)
  const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')
  expect((await page.request.get(String(appleIcon))).status(), 'the home screen icon of an iPhone loads').toBe(200)
})
