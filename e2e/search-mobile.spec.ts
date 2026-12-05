import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { expect, type Locator, type Page, type Request, test } from '@playwright/test'
import { signIn } from './support/auth'

const DESKTOP_VIEWPORT = { width: 1280, height: 900 }
const MOBILE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 430, height: 932 },
]
const BACKGROUND_TASK_VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
]
const SEARCH_TRIGGER = /Search movies, series, music, books/
const ALBUM_MBID = '8e8a594f-2175-38c0-a871-7ebda7a10ad8'

test.describe('mobile search regressions', () => {
  test('the search palette opens a result from the top bar on desktop and at 390px and 430px', async ({ page }) => {
    await signIn(page)
    await stubResourceSearchApis(page)
    const outside = await startSearchCatalogs()

    try {
      for (const viewport of [DESKTOP_VIEWPORT, ...MOBILE_VIEWPORTS]) {
        await test.step(`opens a result at ${viewport.width}px`, async () => {
          await page.setViewportSize(viewport)
          await page.goto('/music')
          // Music's top bar: its tabs show at every width, its title from 768px.
          await expect(page.getByRole('navigation', { name: 'Music', exact: true })).toBeVisible()
          if (viewport.width < 768) await expectNoHorizontalOverflow(page)

          // The top bar can render after its navigation, so wait for a visible trigger instead of checking once.
          const trigger = page.getByRole('button', { name: SEARCH_TRIGGER }).filter({ visible: true }).first()
          await expect(trigger).toBeVisible()
          await trigger.click()
          const palette = page.getByRole('dialog', { name: 'Search' })
          const book = outside.pauseBooks()
          const requests: string[] = []
          const record = (request: Request) => {
            const url = new URL(request.url())
            if (
              url.pathname === '/api/availability' ||
              (url.pathname.startsWith('/api/') && url.searchParams.has('q'))
            ) {
              requests.push(url.pathname === '/api/search' ? (url.searchParams.get('scope') ?? '') : url.pathname)
            }
          }
          page.on('request', record)
          try {
            await palette.getByRole('combobox').fill('Kind of Blue')
            await book.started
            await expect(palette.getByRole('option', { name: /Kind of Blue.*Miles Davis/ })).toBeVisible()
            await expect(palette.getByText("Couldn't load")).toHaveCount(0)
            expect(requests).toEqual(['all'])
            book.finish()
            await expect(palette.getByText("Couldn't load")).toBeVisible()
            await expectNoHorizontalOverflow(page)

            await palette.getByRole('button', { name: /^Music/ }).click()
            await expect(palette.getByRole('option', { name: /Kind of Blue.*Miles Davis/ })).toBeVisible()
            expect(requests).toEqual(['all'])
            await expect(palette.getByText("Couldn't load")).toHaveCount(0)
          } finally {
            book.finish()
            page.off('request', record)
          }

          await palette.getByRole('combobox').press('Enter')
          await page.waitForURL((url) => url.pathname === `/music/albums/${ALBUM_MBID}`)
          await expect(palette).toHaveCount(0)
        })
      }
    } finally {
      await outside.close()
    }
  })

  test('mobile release search route opens filters from the top-right bottom sheet', async ({ page }) => {
    await signIn(page)
    await stubReleaseSearchApis(page)

    for (const viewport of MOBILE_VIEWPORTS) {
      await test.step(`release filters at ${viewport.width}px`, async () => {
        await page.setViewportSize(viewport)
        await page.goto(BOOK_RELEASE_PATH)

        await expect(page.getByRole('heading', { name: 'Matilda', exact: true })).toBeVisible()
        await expect(page.getByText(RELEASE_SEARCH_CONTEXT)).toBeVisible()
        expect(await visibleLocator(page.getByPlaceholder('Filter titles or indexers'))).toBeNull()
        await expect(page.getByText('Roald Dahl Matilda 1988 EPUB')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled()
        await expectNoHorizontalOverflow(page)

        const filtersButton = page.getByRole('button', { name: 'Filters' })
        await expect(filtersButton).toBeVisible()
        await filtersButton.click()

        await expect(page.getByRole('dialog')).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Filters' })).toBeVisible()
        const mobileFilterInput = await visibleLocator(page.getByPlaceholder('Filter titles or indexers'))
        if (!mobileFilterInput) throw new Error('Expected a visible release filter input in the bottom sheet.')
        await expect(mobileFilterInput).toBeVisible()
        await expectNoHorizontalOverflow(page)
      })
    }
  })

  test('desktop release search route uses a page toolbar and result list', async ({ page }) => {
    await signIn(page)
    await stubReleaseSearchApis(page)
    await page.setViewportSize(DESKTOP_VIEWPORT)
    await page.goto(BOOK_RELEASE_PATH)

    await expect(page.getByRole('heading', { name: 'Matilda', exact: true })).toBeVisible()
    await expect(page.getByText(RELEASE_SEARCH_CONTEXT)).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByPlaceholder('Filter titles or indexers')).toBeVisible()
    const resultSummary = await visibleLocator(page.getByText('Showing 1 / 1 results'))
    if (!resultSummary) throw new Error('Expected a visible result summary in the page toolbar.')
    await expect(resultSummary).toBeVisible()
    await expect(page.getByText('Roald Dahl Matilda 1988 EPUB')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeEnabled()
    await expectNoHorizontalOverflow(page)
  })

  test('release search runs in the background and opens completed results from notifications', async ({ page }) => {
    await signIn(page)
    await stubResourceSearchApis(page)
    let searchGate = Promise.resolve()
    await stubReleaseSearchApis(page, () => searchGate)

    for (const viewport of BACKGROUND_TASK_VIEWPORTS) {
      await test.step(`background task at ${viewport.width}px`, async () => {
        let finishSearch: (() => void) | undefined
        searchGate = new Promise<void>((resolve) => {
          finishSearch = resolve
        })
        await page.setViewportSize(viewport)
        await page.goto(BOOK_DETAIL_PATH)
        await expect(bookDetailHeading(page)).toBeVisible()

        await page.getByRole('button', { name: 'Search downloads' }).click()
        await page.getByRole('menuitem', { name: 'Ebook' }).click()
        expect(new URL(page.url()).pathname).toBe(BOOK_DETAIL_PATH)
        await expect(page.getByText('Search started')).toBeVisible()
        const taskToaster = page.locator('[data-sonner-toaster][data-y-position="top"][data-x-position="right"]')
        await expect(taskToaster).toHaveCount(1)
        await expect(taskToaster).toHaveCSS('--offset-top', '5rem')
        await expect(taskToaster).toHaveCSS('--mobile-offset-top', '8rem')
        await expect(page.getByRole('button', { name: '1 search tasks running' })).toBeVisible()

        if (viewport.width < 1024) await page.getByRole('button', { name: 'Open navigation' }).click()
        const booksLink = await visibleLocator(page.locator('a[href="/books"]'))
        if (!booksLink) throw new Error('Expected a visible books navigation link.')
        await booksLink.click()
        await page.waitForURL((url) => url.pathname === '/books/discover')
        await expect(page.getByRole('navigation', { name: 'Books', exact: true })).toBeVisible()

        finishSearch?.()
        await expect(page.getByRole('button', { name: '1 unread search notifications' })).toBeVisible()
        await page.getByRole('button', { name: '1 unread search notifications' }).click()

        const taskDrawer = page.getByRole('dialog')
        await expect(taskDrawer.getByRole('heading', { name: 'Search tasks' })).toBeVisible()
        await expect(taskDrawer.getByText('Matilda', { exact: true })).toBeVisible()
        await expect(taskDrawer.getByText('Completed', { exact: true })).toBeVisible()
        await expect(taskDrawer.getByText('1 results', { exact: true })).toBeVisible()
        await expectNoHorizontalOverflow(page)
        if (viewport.width >= 768) {
          const drawerBox = await taskDrawer.boundingBox()
          expect(drawerBox?.width).toBeLessThanOrEqual(448)
        }

        await taskDrawer.getByRole('button', { name: 'View results' }).click()
        await page.waitForURL((url) => url.pathname === BOOK_RELEASE_PATH)
        await expect(page.getByText(RELEASE_SEARCH_CONTEXT)).toBeVisible()
        await expect(page.getByText('Roald Dahl Matilda 1988 EPUB')).toBeVisible()
      })
    }
  })
})

test('local files and magnets work without remote downloaders on desktop and mobile', async ({ page }) => {
  await signIn(page)
  await stubReleaseSearchApis(page)
  const inputs: unknown[] = []
  let useMagnet = false
  let remoteSubmissions = 0
  await page.route('**/api/downloads', async (route) => {
    const input = route.request().postDataJSON()
    if (input.downloaderId !== undefined) {
      remoteSubmissions += 1
      await route.abort()
      return
    }
    inputs.push(input)
    await route.fulfill({
      status: 201,
      json: {
        id: 'local-fixture',
        kind: useMagnet ? 'magnet' : 'file',
        mediaType: 'application/x-bittorrent',
        href: useMagnet
          ? 'magnet:?xt=urn:btih:local-fixture'
          : `${new URL(page.url()).origin}/api/downloads/local-fixture/content`,
        filename: 'Matilda.torrent',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        links: { self: '/api/downloads/local-fixture' },
      },
    })
  })
  await page.route('**/api/downloads/local-fixture/content', async (route) => {
    await route.fulfill({
      body: 'd4:infod4:name7:Matildaee',
      headers: {
        'content-type': 'application/x-bittorrent',
        'content-disposition': 'attachment; filename="Matilda.torrent"',
      },
    })
  })
  for (const viewport of [DESKTOP_VIEWPORT, MOBILE_VIEWPORTS[0]]) {
    await page.setViewportSize(viewport)
    await page.goto(BOOK_RELEASE_PATH)
    const trigger = page.getByRole('button', { name: 'Download', exact: true })
    await trigger.focus()
    await trigger.press('Enter')
    const local = page.getByRole('menuitem', { name: 'Download locally' })
    await expect(local).toBeVisible()
    const downloaded = page.waitForEvent('download')
    await local.focus()
    await local.press('Enter')
    const file = await downloaded
    expect(file.suggestedFilename()).toBe('Matilda.torrent')
    expect(await readFile(await file.path(), 'utf8')).toBe('d4:infod4:name7:Matildaee')
    await expectNoHorizontalOverflow(page)
    await page.screenshot({ path: test.info().outputPath(`local-download-${viewport.width}.png`) })
  }
  useMagnet = true
  await page.evaluate(() => {
    document.addEventListener(
      'click',
      (event) => {
        const anchor = event.target instanceof Element ? event.target.closest('a') : null
        if (anchor?.href.startsWith('magnet:')) {
          document.documentElement.dataset.localMagnet = anchor.href
          event.preventDefault()
        }
      },
      true,
    )
  })
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Download locally' }).click()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.localMagnet))
    .toBe('magnet:?xt=urn:btih:local-fixture')
  expect(inputs).toEqual(Array.from({ length: 3 }, () => ({ resourceRef: 'torrent-ref:v1:e2e-opaque' })))
  expect(remoteSubmissions).toBe(0)
})

test('local and Airkino downloader choices share a menu and the remote choice still submits a task', async ({
  page,
}) => {
  await signIn(page)
  await stubReleaseSearchApis(page)
  const downloaderId = '90000000-0000-4000-8000-000000000001'
  await page.route('**/api/downloaders', async (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: downloaderId,
            kind: 'airkino_agent',
            description: 'Home agent',
            enabled: true,
            supportedSourceTypes: ['torrent_url', 'magnet', 'http'],
          },
        ],
      },
    }),
  )
  // No storage is configured, so the downloader appears once and the server picks the default storage.
  await page.route(/\/api\/storages(?:\?.*)?$/, async (route) =>
    route.fulfill({ json: { items: [], pagination: { page: 1, pageSize: 50, totalItems: 0, totalPages: 0 } } }),
  )
  const submitted: unknown[] = []
  await page.route('**/api/downloads', async (route) => {
    submitted.push(route.request().postDataJSON())
    await route.fulfill({ status: 201, json: { id: 'remote-task', status: 'submitted' } })
  })
  await page.goto(BOOK_RELEASE_PATH)
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Download locally' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Airkino Agent · Home agent' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('download-menu.png') })
  await page.getByRole('menuitem', { name: 'Airkino Agent · Home agent' }).click()
  await expect.poll(() => submitted.length).toBe(1)
  expect(submitted).toEqual([{ downloaderId, resourceRef: 'torrent-ref:v1:e2e-opaque' }])
})

async function stubResourceSearchApis(page: Page) {
  await page.route(/\/api\/library\/states(?:\?.*)?$/, async (route) => {
    await route.fulfill({ json: { items: [] } })
  })
  await page.route(
    /\/api\/(?:catalog\/albums|charts\/(?:album-editions-popular|recordings-popular)\/entries)(?:\?.*)?$/,
    async (route) => {
      await route.fulfill({ json: emptyResourcePage() })
    },
  )
  await page.route(/\/api\/(?:catalog\/books|charts\/books-trending\/entries)(?:\?.*)?$/, async (route) => {
    await route.fulfill({ json: emptyResourcePage() })
  })
}

async function stubReleaseSearchApis(page: Page, getSearchGate: () => Promise<void> = () => Promise.resolve()) {
  await page.route(/\/api\/library\/states(?:\?.*)?$/, async (route) => {
    await route.fulfill({ json: { items: [] } })
  })
  await page.route(/\/api\/downloaders(?:\?.*)?$/, async (route) => {
    await route.fulfill({ json: { items: [] } })
  })
  await page.route(`**/api/catalog/books/${encodeURIComponent(BOOK_RELEASE_KEY)}*`, async (route) => {
    await route.fulfill({ json: bookDetails() })
  })
  await page.route(/\/api\/torrents(?:\?.*)?$/, async (route) => {
    await getSearchGate()
    await route.fulfill({
      json: {
        items: [
          {
            ...indexerRelease(),
            resourceRef: 'torrent-ref:v1:e2e-opaque',
            resourceRefExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          },
        ],
        pagination: { page: 1, pageSize: 50, totalItems: 1, totalPages: 1 },
      },
    })
  })
}

async function startSearchCatalogs() {
  const providers = ['tmdb', 'musicbrainz', 'coverartarchive', 'openlibrary', 'deezer']
  let holdBooks = () => Promise.resolve()
  const server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://outside').pathname
    const json = (status: number, payload: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(payload))
    }
    switch (path) {
      case '/v1/providers':
        return json(200, { providers: providers.map((id) => ({ id, name: id, basePath: `/v1/${id}` })) })
      case '/v1/tmdb/search/multi':
        return json(200, { page: 1, total_pages: 0, total_results: 0, results: [] })
      case '/v1/tmdb/search/person':
        return json(200, { results: [] })
      case '/v1/tmdb/genre/movie/list':
      case '/v1/tmdb/genre/tv/list':
        return json(200, { genres: [] })
      case '/v1/search/albums':
        return json(200, {
          items: [
            {
              releaseGroup: ALBUM_MBID,
              title: 'Kind of Blue',
              primaryType: 'album',
              firstReleaseDate: '1959-08-17',
              secondaryTypes: [],
              artist: 'Miles Davis',
              artists: [],
              imageUrl: null,
              thumbnailUrl: null,
              fallbackImageUrl: null,
            },
          ],
          pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
          degraded: false,
        })
      case '/v1/search/artists':
      case '/v1/search/songs':
        return json(200, { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 }, degraded: false })
      case '/v1/openlibrary/search.json':
        await holdBooks()
        return json(502, {})
      default:
        return json(404, {})
    }
  })
  await new Promise<void>((resolve) => server.listen(Number(process.env.E2E_OUTSIDE_PORT), '127.0.0.1', resolve))
  return {
    pauseBooks() {
      const started = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()
      holdBooks = () => {
        started.resolve()
        return released.promise
      }
      return { started: started.promise, finish: () => released.resolve() }
    },
    close() {
      server.closeAllConnections()
      return new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const viewportWidth = Math.ceil(window.visualViewport?.width ?? window.innerWidth)
        return Math.max(document.documentElement.scrollWidth - viewportWidth, document.body.scrollWidth - viewportWidth)
      }),
    )
    .toBeLessThanOrEqual(0)
}

async function visibleLocator(locator: Locator) {
  const count = await locator.count()
  for (let index = 0; index < count; index += 1) {
    const candidate = locator.nth(index)
    if (await candidate.isVisible()) return candidate
  }

  return null
}

function bookDetailHeading(page: Page) {
  return page.getByRole('heading', { name: 'Matilda', exact: true }).last()
}

function emptyResourcePage() {
  return {
    items: [],
    pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
  }
}

const BOOK_RELEASE_KEY = 'openlibrary:work:OL45883W'
const BOOK_DETAIL_PATH = '/books/OL45883W'
const BOOK_RELEASE_PATH = `${BOOK_DETAIL_PATH}/releases/ebook`
const RELEASE_SEARCH_CONTEXT = 'Ebook / 1988 / Search query: Matilda Roald Dahl 1988 ebook'

function bookDetails() {
  return {
    mediaKey: BOOK_RELEASE_KEY,
    title: 'Matilda',
    authors: ['Roald Dahl'],
    languages: ['eng'],
    firstPublishYear: 1988,
    coverUrl: null,
    isbnCandidates: ['9780140328721'],
    editionKeys: ['OL7353617M'],
    aliases: ['Matilda, or, The Child Genius'],
    description: 'A clever child loves books.',
    covers: [],
    workKey: BOOK_RELEASE_KEY,
    editionKey: 'openlibrary:edition:OL7353617M',
    editions: [],
  }
}

function indexerRelease() {
  return {
    id: 'release-1',
    downloadTarget: 'ebook',
    title: 'Roald Dahl Matilda 1988 EPUB',
    fileName: null,
    indexer: 'Prowlarr',
    size: 1024 * 1024 * 700,
    quality: {
      resolution: 'other',
      source: 'unknown',
      codec: null,
      hdr: null,
      audio: null,
      tier: 'unknown',
      warnings: [],
    },
    availability: { tier: 'high' },
    seeders: 42,
    leechers: 1,
    files: 10,
    publishDate: '2026-07-01T00:00:00.000Z',
    sourceType: 'torrent_url',
    infoUrl: 'https://example.test/release-1',
    categories: ['Books', 'Ebook'],
    categoryIds: [7000, 7020],
    indexerFlags: [],
    imdbId: null,
    tmdbId: null,
    tvdbId: null,
  }
}
