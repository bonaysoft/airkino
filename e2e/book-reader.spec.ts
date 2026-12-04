import { readFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'
import { expect, type Frame, type Page, test } from '@playwright/test'
import { signIn } from './support/auth'

const KEY = 'openlibrary:work:OL0000001W'
const FILE_ID = '44444444-4444-4444-8444-444444444444'
/** The start of chapter two (the second item of the spine). */
const CHAPTER_TWO = 'epubcfi(/6/4!/4/2/1:0)'

const page = (title: string, body: string, head = '') =>
  `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title>${head}</head><body>${body}</body></html>`

/**
 * A small EPUB: its first chapter tries every way a page can run a script, the second fills
 * several pages, and the third (nested under the second in the contents) carries a footnote.
 */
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
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml" properties="scripted"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="three" href="three.xhtml" media-type="application/xhtml+xml"/><item id="notes" href="notes.xhtml" media-type="application/xhtml+xml"/><item id="evil" href="evil.js" media-type="text/javascript"/></manifest>
<spine><itemref idref="one"/><itemref idref="two"/><itemref idref="three"/><itemref idref="notes" linear="no"/></spine></package>`,
    ],
    [
      'OEBPS/nav.xhtml',
      page(
        'Contents',
        '<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="one.xhtml">Chapter One</a></li><li><a href="two.xhtml">Chapter Two</a><ol><li><a href="three.xhtml">Chapter Three</a></li></ol></li></ol></nav>',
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
    [
      'OEBPS/three.xhtml',
      page(
        'Three',
        '<h1>Chapter Three</h1><p>The keeper climbed to the lighthouse lamp.<a xmlns:epub="http://www.idpf.org/2007/ops" epub:type="noteref" href="notes.xhtml#n1">1</a></p>',
      ),
    ],
    [
      'OEBPS/notes.xhtml',
      page(
        'Notes',
        '<aside xmlns:epub="http://www.idpf.org/2007/ops" epub:type="footnote" id="n1"><p>The lamp burned whale oil.</p></aside>',
      ),
    ],
    ['OEBPS/evil.js', "top.bookScript = 'file'"],
  ])
}

/** An uncompressed zip of the given files, in order (EPUB wants `mimetype` first and stored). */
function zip(files: Array<[string, string | Buffer]>): Buffer {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, text] of files) {
    const data = typeof text === 'string' ? Buffer.from(text) : text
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

interface Highlight {
  id: string
  location: string
  quote: string
  color: string
  note: string | null
  chapter: string | null
}

/**
 * The drive holds the sample EPUB, with the member's place saved at `location`; saves are recorded,
 * and the member's highlights are kept as the API keeps them.
 */
async function holdBook(browser: Page, location: string | null) {
  const saves: Array<{ location: string; chapter: string | null; fraction: number }> = []
  const highlights: Highlight[] = []
  const epub = sampleEpub()
  await browser.route('**/api/book-library/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith(`/files/${FILE_ID}/content`)) {
      return route.fulfill({ status: 200, contentType: 'application/epub+zip', body: epub })
    }
    const annotation = url.pathname.match(/\/files\/[^/]+\/annotations(?:\/([^/]+))?$/)
    if (annotation) {
      const [, id] = annotation
      const stamp = { fileId: FILE_ID, createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z' }
      if (request.method() === 'GET')
        return route.fulfill({ json: { items: highlights.map((item) => ({ ...item, ...stamp })) } })
      if (request.method() === 'POST') {
        const created = { id: crypto.randomUUID(), note: null, chapter: null, ...request.postDataJSON() }
        highlights.push(created)
        return route.fulfill({ status: 201, json: { ...created, ...stamp } })
      }
      const at = highlights.findIndex((item) => item.id === id)
      if (request.method() === 'PATCH') {
        highlights[at] = { ...highlights[at], ...request.postDataJSON() }
        return route.fulfill({ json: { ...highlights[at], ...stamp } })
      }
      highlights.splice(at, 1)
      return route.fulfill({ status: 204 })
    }
    if (request.method() === 'PUT' && url.pathname.includes('/progress/ebook')) {
      const saved = request.postDataJSON()
      saves.push(saved)
      return route.fulfill({
        json: { format: 'ebook', chapter: null, ...saved, updatedAt: '2026-12-04T00:00:00.000Z' },
      })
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
  return { saves, highlights }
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

test('the contents, a search, the progress bar and a footnote move around an EPUB [spec: books/reader-navigation]', async ({
  page: browser,
}) => {
  await signIn(browser)
  await holdBook(browser, null)
  await browser.goto(readerPath)
  await expect.poll(() => bookText(browser)).toContain('First chapter text.')

  // The contents, nested as the book nests them.
  await browser.getByRole('button', { name: 'Contents' }).click()
  const contents = browser.getByRole('navigation', { name: 'Contents' })
  await expect(contents.getByRole('button')).toHaveText(['Chapter One', 'Chapter Two', 'Chapter Three'])
  await contents.getByRole('button', { name: 'Chapter Three' }).click()
  await expect.poll(() => bookText(browser)).toContain('The keeper climbed')
  await expect(browser.locator('header').getByText('Chapter Three', { exact: true })).toBeVisible()

  // A footnote opens over the page; the page stays where it was.
  await clickInBook(browser, 'a[href*="n1"]')
  const note = browser.getByRole('dialog', { name: 'Note' })
  await expect.poll(() => frameTextIn(browser, 'The lamp burned whale oil.')).toBe(true)
  await expect(note).toBeVisible()
  await browser.keyboard.press('Escape')
  await expect(note).toHaveCount(0)
  await expect.poll(() => bookText(browser)).toContain('The keeper climbed')

  // A search of the whole book, then a match.
  await browser.getByRole('button', { name: 'Search in book' }).click()
  const search = browser.getByRole('searchbox', { name: 'Search in book' })
  await search.fill('paragraph 42')
  await search.press('Enter')
  await expect(browser.getByText('1 match')).toBeVisible()
  await browser.getByRole('button', { name: /paragraph 42/ }).click()
  await expect.poll(() => bookText(browser)).toContain('Second chapter paragraph 42')

  // The progress bar goes back to the start of the book.
  await browser.getByRole('slider', { name: 'Reading progress' }).fill('0')
  await expect.poll(() => bookText(browser)).toContain('First chapter text.')
})

test('reading settings lay the book out at once and stay for the next book [spec: books/reading-settings]', async ({
  page: browser,
}) => {
  await signIn(browser)
  await holdBook(browser, CHAPTER_TWO)
  await browser.goto(readerPath)
  await expect.poll(() => bookText(browser)).toContain('Chapter Two')

  await browser.getByRole('button', { name: 'Reading settings' }).click()
  await browser.getByRole('button', { name: 'Larger text' }).click()
  await browser.getByRole('button', { name: 'Larger text' }).click()
  await browser.getByRole('button', { name: 'Loose' }).click()
  await browser.getByRole('button', { name: 'Scroll' }).click()
  await expect.poll(() => bookFontSize(browser)).toBe('20.8px')
  await expect(browser.getByRole('button', { name: 'Next page' })).toHaveCount(0)

  await browser.reload()
  await expect.poll(() => bookText(browser)).toContain('Chapter Two')
  await expect.poll(() => bookFontSize(browser)).toBe('20.8px')
  await expect(browser.getByRole('button', { name: 'Next page' })).toHaveCount(0)
})

/** Clicks an element inside the book's page that is showing. */
test('a passage is highlighted, noted, listed and removed [spec: books/highlights-and-notes]', async ({
  page: browser,
}) => {
  await signIn(browser)
  const { highlights } = await holdBook(browser, CHAPTER_TWO)
  await browser.goto(readerPath)
  await expect.poll(() => bookText(browser)).toContain('Second chapter paragraph 1,')

  // Selecting text in the page offers the highlight menu; a colour saves it.
  await selectInBook(browser, 'Second chapter paragraph 1,')
  await browser.getByRole('button', { name: 'Highlight: green' }).click()
  await expect.poll(() => highlights.length).toBe(1)
  expect(highlights[0]).toMatchObject({ quote: 'Second chapter paragraph 1,', color: 'green', chapter: 'Chapter Two' })
  expect(highlights[0].location).toMatch(/^epubcfi\(\/6\/4!.*,.*,/)
  await expect(browser.getByRole('toolbar', { name: 'Highlights & notes' })).toHaveCount(0)

  // The highlight is drawn over the text: tapping it offers its colour, a note and removal.
  const menu = browser.getByRole('toolbar', { name: 'Highlights & notes' })
  // The highlight is drawn once the save lands, so the first tap may come before it.
  await expect(async () => {
    await tapTextInBook(browser, 'chapter paragraph 1,')
    await expect(menu).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await expect(menu.getByRole('button', { name: 'Highlight: green' })).toHaveAttribute('aria-pressed', 'true')
  await menu.getByRole('button', { name: 'Edit note' }).click()
  await browser.getByRole('textbox', { name: 'Add note' }).fill('Where it all begins')
  await browser.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => highlights[0]?.note).toBe('Where it all begins')

  // The list of highlights survives a reload and goes back to the passage.
  await browser.getByRole('slider', { name: 'Reading progress' }).fill('0')
  await expect.poll(() => bookText(browser)).toContain('First chapter text.')
  await browser.reload()
  await browser.getByRole('button', { name: 'Highlights & notes' }).click()
  const list = browser.getByRole('list', { name: 'Highlights & notes' })
  await expect(list).toContainText('Where it all begins')
  await list.getByRole('button', { name: /Second chapter paragraph 1,/ }).click()
  await expect.poll(() => bookText(browser)).toContain('Second chapter paragraph 1,')

  await browser.getByRole('button', { name: 'Highlights & notes' }).click()
  await list.getByRole('button', { name: 'Remove highlight' }).click()
  await expect.poll(() => highlights.length).toBe(0)
  await expect(browser.getByText('Select some text to highlight it or add a note.')).toBeVisible()
})

test('the book is read aloud sentence by sentence, marked as it goes and on into the next chapter [spec: books/read-aloud]', async ({
  page: browser,
}) => {
  // A browser's voice, which says each sentence in a moment and keeps what it said.
  await browser.addInitScript(() => {
    const said: string[] = []
    let queue: SpeechSynthesisUtterance[] = []
    let speaking = false
    const sayNext = () => {
      const utterance = queue.shift()
      if (!utterance) {
        speaking = false
        return
      }
      speaking = true
      utterance.onstart?.(new Event('start') as SpeechSynthesisEvent)
      setTimeout(() => {
        said.push(utterance.text)
        utterance.onend?.(new Event('end') as SpeechSynthesisEvent)
        sayNext()
      }, 40)
    }
    Object.assign(window, { said })
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        speak(utterance: SpeechSynthesisUtterance) {
          queue.push(utterance)
          if (!speaking) setTimeout(sayNext)
        },
        cancel() {
          queue = []
        },
      },
    })
  })
  await signIn(browser)
  await holdBook(browser, null)
  await browser.goto(readerPath)
  await expect.poll(() => bookText(browser)).toContain('First chapter text.')

  await browser.getByRole('button', { name: 'Read aloud' }).click()
  const bar = browser.getByRole('toolbar', { name: 'Read aloud' })
  await expect(bar).toBeVisible()
  const said = () => browser.evaluate(() => (window as unknown as { said: string[] }).said)
  await expect.poll(said).toContain('First chapter text.')
  // The next chapter opens and is read on, its sentence marked in the page as it is read.
  await expect.poll(said, { timeout: 10_000 }).toContain('Chapter Two')
  await expect.poll(() => readAloudMarked(browser)).toBe(true)
  await expect(browser.locator('header').getByText('Chapter Two', { exact: true })).toBeVisible()

  await bar.getByRole('button', { name: 'Pause reading aloud' }).click()
  const paused = (await said()).length
  await browser.waitForTimeout(300)
  expect((await said()).length).toBeLessThanOrEqual(paused + 1)
  await bar.getByRole('button', { name: 'Resume reading aloud' }).click()
  await expect.poll(async () => (await said()).length).toBeGreaterThan(paused + 1)

  await bar.getByRole('button', { name: 'Stop reading aloud' }).click()
  await expect(bar).toHaveCount(0)
  await expect.poll(() => readAloudMarked(browser)).toBe(false)
})

/** Whether a page of the book marks a sentence as the one being read. */
async function readAloudMarked(browser: Page): Promise<boolean> {
  const marked = await Promise.all(
    browser
      .frames()
      .filter((frame) => frame.url().startsWith('blob:'))
      .map((frame) =>
        frame
          .evaluate(
            () =>
              (CSS as unknown as { highlights?: Map<string, unknown> }).highlights?.has('airkino-read-aloud') ?? false,
          )
          .catch(() => false),
      ),
  )
  return marked.some(Boolean)
}

/** Where `text` sits on the screen, from its first letter to its last, in the book's page that shows it. */
async function textOnScreen(browser: Page, text: string) {
  for (const frame of browser.frames().filter((item) => item.url().startsWith('blob:'))) {
    const box = await frame
      .evaluate((wanted) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent?.indexOf(wanted) ?? -1
          if (at < 0) continue
          const range = document.createRange()
          range.setStart(node, at)
          range.setEnd(node, at + wanted.length)
          const rects = range.getClientRects()
          const first = rects[0]
          const last = rects[rects.length - 1]
          return {
            x1: first.left + 1,
            y1: first.top + first.height / 2,
            x2: last.right - 1,
            y2: last.top + last.height / 2,
          }
        }
        return null
      }, text)
      .catch(() => null)
    const frameBox = box ? await (await frame.frameElement()).boundingBox() : null
    if (box && frameBox) {
      return {
        start: { x: frameBox.x + box.x1, y: frameBox.y + box.y1 },
        end: { x: frameBox.x + box.x2, y: frameBox.y + box.y2 },
      }
    }
  }
  throw new Error(`No page of the book shows ${text}`)
}

/** Selects `text` in the book's page as a member would, by dragging across it. */
async function selectInBook(browser: Page, text: string) {
  const { start, end } = await textOnScreen(browser, text)
  await browser.mouse.move(start.x, start.y)
  await browser.mouse.down()
  await browser.mouse.move(end.x, end.y, { steps: 5 })
  await browser.mouse.up()
}

/** Taps the middle of `text` in the book's page. */
async function tapTextInBook(browser: Page, text: string) {
  const { start, end } = await textOnScreen(browser, text)
  await browser.mouse.click((start.x + end.x) / 2, (start.y + end.y) / 2)
}

async function clickInBook(browser: Page, selector: string) {
  for (const frame of browser.frames().filter((item) => item.url().startsWith('blob:'))) {
    const target = frame.locator(selector)
    if ((await target.count()) > 0 && (await target.first().isVisible())) {
      await target.first().click()
      return
    }
  }
  throw new Error(`Nothing matches ${selector} in the book`)
}

async function frameTextIn(browser: Page, text: string): Promise<boolean> {
  return (await bookText(browser)).includes(text)
}

/** The text size the book's pages are set in, in pixels (16px is the browser's own). */
async function bookFontSize(browser: Page): Promise<string> {
  const sizes = await Promise.all(
    browser
      .frames()
      .filter((frame) => frame.url().startsWith('blob:'))
      .map((frame) =>
        frame
          .evaluate(() => (document.body?.innerText ? getComputedStyle(document.documentElement).fontSize : ''))
          .catch(() => ''),
      ),
  )
  return sizes.find(Boolean) ?? ''
}

const PDF_KEY = 'openlibrary:work:OL0000002W'
const PDF_ID = '55555555-5555-4555-8555-555555555555'

/** A three-page PDF whose outline names each page, with a line of text on every page. */
function samplePdf(): Buffer {
  const texts = ['Opening page of the sample.', 'The middle page mentions a lighthouse.', 'The closing page.']
  const objects: string[] = []
  const add = (body: string) => objects.push(body) // object number = position + 1
  add('<< /Type /Catalog /Pages 2 0 R /Outlines 3 0 R /PageMode /UseOutlines >>')
  add('<< /Type /Pages /Kids [7 0 R 9 0 R 11 0 R] /Count 3 >>')
  add('<< /Type /Outlines /First 4 0 R /Last 6 0 R /Count 3 >>')
  const titles = ['Opening', 'Middle', 'Closing']
  for (let i = 0; i < 3; i += 1) {
    const links = [i > 0 ? `/Prev ${4 + i - 1} 0 R` : '', i < 2 ? `/Next ${4 + i + 1} 0 R` : ''].join(' ')
    add(`<< /Title (${titles[i]}) /Parent 3 0 R ${links} /Dest [${7 + i * 2} 0 R /Fit] >>`)
  }
  for (let i = 0; i < 3; i += 1) {
    const stream = `BT /F1 18 Tf 72 700 Td (${texts[i]}) Tj ET`
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${8 + i * 2} 0 R /Resources << /Font << /F1 13 0 R >> >> >>`,
    )
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  }
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(out))
    out += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function holdPdf(browser: Page) {
  const pdf = samplePdf()
  await browser.route('**/api/book-library/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith(`/files/${PDF_ID}/content`)) {
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: pdf })
    }
    if (request.method() === 'PUT') {
      return route.fulfill({
        json: { format: 'ebook', chapter: null, ...request.postDataJSON(), updatedAt: '2026-12-04T00:00:00.000Z' },
      })
    }
    if (url.pathname.endsWith(`/books/${encodeURIComponent(PDF_KEY)}`) || url.pathname.endsWith(`/books/${PDF_KEY}`)) {
      return route.fulfill({
        json: {
          book: {
            mediaKey: PDF_KEY,
            title: 'PDF Sample',
            authors: ['Airkino'],
            firstPublishYear: 2026,
            coverUrl: null,
            subjects: [],
            formats: ['ebook'],
            progress: [],
            addedAt: '2026-12-04T00:00:00.000Z',
          },
          files: [
            {
              id: PDF_ID,
              format: 'ebook',
              fileFormat: 'pdf',
              partNumber: null,
              title: 'PDF Sample',
              fileName: 'PDF Sample.pdf',
              sizeBytes: pdf.length,
              contentUrl: `/api/book-library/files/${PDF_ID}/content`,
              downloadUrl: `/api/book-library/files/${PDF_ID}/content?download=1`,
            },
          ],
        },
      })
    }
    return route.continue()
  })
}

test('a PDF has its outline as contents, a search of its text and a page bar [spec: books/reader-navigation]', async ({
  page: browser,
}) => {
  await signIn(browser)
  await holdPdf(browser)
  await browser.goto(`/books/${encodeURIComponent(PDF_KEY)}/read`)
  const pageLabel = browser.getByTestId('pdf-page-number')
  await expect(pageLabel).toHaveText('Page 1 of 3')

  await browser.getByRole('button', { name: 'Contents' }).click()
  const contents = browser.getByRole('navigation', { name: 'Contents' })
  await expect(contents.getByRole('button')).toHaveText(['Opening', 'Middle', 'Closing'])
  await contents.getByRole('button', { name: 'Closing' }).click()
  await expect(pageLabel).toHaveText('Page 3 of 3')
  await expect(browser.locator('header').getByText('Closing', { exact: true })).toBeVisible()

  await browser.getByRole('button', { name: 'Search in book' }).click()
  const search = browser.getByRole('searchbox', { name: 'Search in book' })
  await search.fill('lighthouse')
  await search.press('Enter')
  await expect(browser.getByText('1 match')).toBeVisible()
  await browser.getByRole('button', { name: /mentions a lighthouse/ }).click()
  await expect(pageLabel).toHaveText('Page 2 of 3')

  await browser.getByRole('slider', { name: 'Reading progress' }).fill('1')
  await expect(pageLabel).toHaveText('Page 1 of 3')
})

/** Holds one ebook file of the given format under a book of its own; saves answer as the API does. */
async function holdFile(browser: Page, format: string, body: Buffer) {
  const key = `openlibrary:work:OL00000${format.length}${format.charCodeAt(0)}W`
  const id = `66666666-6666-4666-8666-${String(format.charCodeAt(0)).padStart(12, '0')}`
  const fileName = `Sample.${format}`
  await browser.route('**/api/book-library/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith(`/files/${id}/content`)) {
      return route.fulfill({ status: 200, contentType: 'application/octet-stream', body })
    }
    if (request.method() === 'PUT') {
      return route.fulfill({
        json: { format: 'ebook', chapter: null, ...request.postDataJSON(), updatedAt: '2026-12-04T00:00:00.000Z' },
      })
    }
    if (url.pathname.endsWith(`/books/${encodeURIComponent(key)}`) || url.pathname.endsWith(`/books/${key}`)) {
      return route.fulfill({
        json: {
          book: {
            mediaKey: key,
            title: `${format.toUpperCase()} Sample`,
            authors: ['Airkino'],
            firstPublishYear: 2026,
            coverUrl: null,
            subjects: [],
            formats: ['ebook'],
            progress: [],
            addedAt: '2026-12-04T00:00:00.000Z',
          },
          files: [
            {
              id,
              format: 'ebook',
              fileFormat: format,
              partNumber: null,
              title: 'Sample',
              fileName,
              sizeBytes: body.length,
              contentUrl: `/api/book-library/files/${id}/content`,
              downloadUrl: `/api/book-library/files/${id}/content?download=1`,
            },
          ],
        },
      })
    }
    return route.continue()
  })
  return `/books/${encodeURIComponent(key)}/read`
}

/** A FictionBook with two titled sections. */
function sampleFb2(): Buffer {
  return Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><book-title>FB2 Sample</book-title><author><first-name>Air</first-name><last-name>Kino</last-name></author><lang>en</lang></title-info></description>
<body>
<section><title><p>Fiction Chapter One</p></title><p>The first FictionBook chapter begins here.</p></section>
<section><title><p>Fiction Chapter Two</p></title><p>The second FictionBook chapter mentions a harbour.</p></section>
</body>
</FictionBook>`)
}

/** A one-pixel PNG of the given colour. */
function pixel(rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const raw = deflateSync(Buffer.from([0, ...rgb]))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', raw),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

for (const [format, first, chapterTwo, second] of [
  ['mobi', 'The first Kindle chapter begins here.', 'Kindle Chapter Two', 'mentions an observatory'],
  ['azw3', 'The first Kindle chapter begins here.', 'Kindle Chapter Two', 'mentions an observatory'],
  ['fb2', 'The first FictionBook chapter begins here.', 'Fiction Chapter Two', 'mentions a harbour'],
] as const) {
  test(`a ${format.toUpperCase()} book opens in the reader with its contents [spec: books/read-in-browser]`, async ({
    page: browser,
  }) => {
    await signIn(browser)
    const body = format === 'fb2' ? sampleFb2() : readFileSync(new URL(`./fixtures/sample.${format}`, import.meta.url))
    await browser.goto(await holdFile(browser, format, body))
    await expect.poll(() => bookText(browser)).toContain(first)
    await browser.getByRole('button', { name: 'Contents' }).click()
    await browser.getByRole('navigation', { name: 'Contents' }).getByRole('button', { name: chapterTwo }).click()
    await expect.poll(() => bookText(browser)).toContain(second)
  })
}

test('a CBZ comic opens page by page in the reader [spec: books/read-in-browser]', async ({ page: browser }) => {
  await signIn(browser)
  const comic = zip([
    ['page-01.png', pixel([200, 30, 30])],
    ['page-02.png', pixel([30, 200, 30])],
    ['page-03.png', pixel([30, 30, 200])],
  ])
  await browser.goto(await holdFile(browser, 'cbz', comic))
  await expect.poll(() => comicImages(browser)).toBeGreaterThan(0)
  // A comic keeps its pages as drawn: there are no text settings for it.
  await expect(browser.getByRole('button', { name: 'Reading settings' })).toHaveCount(0)
  const before = await browser.getByTestId('reader-percent').textContent()
  await browser.getByRole('button', { name: 'Next page' }).click()
  await expect(browser.getByTestId('reader-percent')).not.toHaveText(before ?? '')
})

async function comicImages(browser: Page): Promise<number> {
  const counts = await Promise.all(
    browser
      .frames()
      .filter((frame) => frame.url().startsWith('blob:'))
      .map((frame) => frame.evaluate(() => document.images.length).catch(() => 0)),
  )
  return counts.reduce((sum, count) => sum + count, 0)
}
