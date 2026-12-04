import { crc32 } from 'node:zlib'
import { expect, type Frame, type Page, test } from '@playwright/test'
import { signIn } from './support/auth'

const KEY = 'openlibrary:work:OL0000001W'
const FILE_ID = '44444444-4444-4444-8444-444444444444'
/** The start of chapter two (the second item of the spine). */
const CHAPTER_TWO = 'epubcfi(/6/4!/4/2/1:0)'

const page = (title: string, body: string, head = '') =>
  `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title>${head}</head><body>${body}</body></html>`

/** A small EPUB whose first chapter tries every way a page can run a script. */
function sampleEpub(): Buffer {
  const longText = Array.from(
    { length: 60 },
    (_, i) => `<p>Second chapter paragraph ${i + 1}, long enough to fill the page with words.</p>`,
  ).join('')
  return zip([
    ['mimetype', 'application/epub+zip'],
    [
      'META-INF/container.xml',
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ],
    [
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">airkino-e2e</dc:identifier><dc:title>Reader Sample</dc:title><dc:language>en</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml" properties="scripted"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="evil" href="evil.js" media-type="text/javascript"/></manifest>
<spine><itemref idref="one"/><itemref idref="two"/></spine></package>`,
    ],
    [
      'OEBPS/nav.xhtml',
      page(
        'Contents',
        '<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="one.xhtml">Chapter One</a></li><li><a href="two.xhtml">Chapter Two</a></li></ol></nav>',
      ),
    ],
    [
      'OEBPS/one.xhtml',
      page(
        'One',
        `<p>First chapter text.</p><img src="missing.png" onerror="top.bookScript = 'handler'"/><script>top.bookScript = 'inline'</script>`,
        '<script src="evil.js"></script>',
      ),
    ],
    ['OEBPS/two.xhtml', page('Two', `<h1>Chapter Two</h1>${longText}`)],
    ['OEBPS/evil.js', "top.bookScript = 'file'"],
  ])
}

/** An uncompressed zip of the given files, in order (EPUB wants `mimetype` first and stored). */
function zip(files: Array<[string, string]>): Buffer {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, text] of files) {
    const data = Buffer.from(text)
    const nameBytes = Buffer.from(name)
    const crc = crc32(data)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(nameBytes.length, 26)
    local.push(header, nameBytes, data)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(nameBytes.length, 28)
    entry.writeUInt32LE(offset, 42)
    central.push(entry, nameBytes)
    offset += header.length + nameBytes.length + data.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

/** The drive holds the sample EPUB, with the member's place saved at `location`; saves are recorded. */
async function holdBook(browser: Page, location: string | null) {
  const saves: Array<{ location: string; chapter: string | null; fraction: number }> = []
  const epub = sampleEpub()
  await browser.route('**/api/book-library/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith(`/files/${FILE_ID}/content`)) {
      return route.fulfill({ status: 200, contentType: 'application/epub+zip', body: epub })
    }
    if (request.method() === 'PUT' && url.pathname.includes('/progress/ebook')) {
      saves.push(request.postDataJSON())
      return route.fulfill({ status: 204 })
    }
    if (url.pathname.endsWith(`/books/${encodeURIComponent(KEY)}`) || url.pathname.endsWith(`/books/${KEY}`)) {
      return route.fulfill({
        json: {
          book: {
            mediaKey: KEY,
            title: 'Reader Sample',
            authors: ['Airkino'],
            firstPublishYear: 2026,
            coverUrl: null,
            subjects: [],
            formats: ['ebook'],
            progress: location
              ? [
                  {
                    format: 'ebook',
                    fileId: FILE_ID,
                    location,
                    fraction: 0.5,
                    chapter: 'Chapter Two',
                    updatedAt: '2026-12-04T00:00:00.000Z',
                  },
                ]
              : [],
            addedAt: '2026-12-04T00:00:00.000Z',
          },
          files: [
            {
              id: FILE_ID,
              format: 'ebook',
              fileFormat: 'epub',
              partNumber: null,
              title: 'Reader Sample',
              fileName: 'Reader Sample.epub',
              sizeBytes: epub.length,
              contentUrl: `/api/book-library/files/${FILE_ID}/content`,
              downloadUrl: `/api/book-library/files/${FILE_ID}/content?download=1`,
            },
          ],
        },
      })
    }
    return route.continue()
  })
  return { saves }
}

/** The book's page currently in the reader (foliate-js shows each section in a frame of its own). */
async function bookText(browser: Page): Promise<string> {
  const texts = await Promise.all(
    browser
      .frames()
      .filter((frame: Frame) => frame.url().startsWith('blob:'))
      .map((frame) => frame.evaluate(() => document.body?.innerText ?? '').catch(() => '')),
  )
  return texts.join('\n')
}

async function imagesSettled(browser: Page): Promise<boolean> {
  const frames = browser.frames().filter((frame) => frame.url().startsWith('blob:'))
  const settled = await Promise.all(
    frames.map((frame) =>
      frame
        .evaluate(() => document.images.length > 0 && Array.from(document.images).every((image) => image.complete))
        .catch(() => false),
    ),
  )
  return settled.some(Boolean)
}

const readerPath = `/books/${encodeURIComponent(KEY)}/read`

test('an EPUB opens where the member stopped, and a page turn saves the new place [spec: books/read-in-browser]', async ({
  page: browser,
}) => {
  await signIn(browser)
  const { saves } = await holdBook(browser, CHAPTER_TWO)
  await browser.goto(readerPath)

  await expect.poll(() => bookText(browser)).toContain('Chapter Two')
  await expect(browser.getByText('Chapter Two', { exact: true })).toBeVisible()

  await browser.getByRole('button', { name: 'Next page' }).click()
  await expect.poll(() => saves.at(-1)?.chapter, { timeout: 5_000 }).toBe('Chapter Two')
  expect(saves.at(-1)?.location).toMatch(/^epubcfi\(\/6\/4!/)
  expect(saves.at(-1)?.fraction).toBeGreaterThan(0)
})

test('a saved place the file no longer has opens the EPUB at its start [spec: books/read-in-browser]', async ({
  page: browser,
}) => {
  await signIn(browser)
  await holdBook(browser, 'epubcfi(/6/40!/4/2/1:0)')
  await browser.goto(readerPath)
  await expect.poll(() => bookText(browser)).toContain('First chapter text.')
  await expect(browser.getByText('This book could not open. You can download it instead.')).toHaveCount(0)
})

test("a book's own scripts never run in the reader [spec: books/book-scripts-blocked]", async ({ page: browser }) => {
  await signIn(browser)
  await holdBook(browser, null)
  await browser.goto(readerPath)
  await expect.poll(() => bookText(browser)).toContain('First chapter text.')
  // The page has finished loading (its broken image has failed), so any script of it would have run by now.
  await expect.poll(() => imagesSettled(browser)).toBe(true)
  expect(await browser.evaluate(() => (window as unknown as { bookScript?: string }).bookScript)).toBeUndefined()
})
