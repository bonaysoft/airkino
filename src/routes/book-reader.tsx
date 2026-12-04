import type { BookProgress, LibraryBookFile } from '@shared/types'
import type {
  FoliateBook,
  FoliateDataDetail,
  FoliateLoadDetail,
  FoliateLocation,
  FoliateView,
} from 'foliate-js/view.js'
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Minus, Plus } from 'lucide-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useSearchParams } from 'react-router'
import { bookPath } from '@/components/books/book-format'
import { EmptyList } from '@/components/title/films-chrome'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibraryBook, useSaveBookProgress } from '@/hooks/use-book-queries'
import { cn } from '@/lib/utils'

/** How long the reader waits after a page turn before saving the member's place. */
const SAVE_AFTER_MS = 1_500
const FONT_SIZES = [90, 100, 115, 130, 150] as const

/** Where the reader stands, as it reports it. */
interface ReaderPlace {
  location: string
  fraction: number
  chapter: string | null
}

/**
 * Reading a held ebook in the browser (book.html: "Read in the browser", the default). EPUB opens
 * in a paginated reader and PDF page by page; either goes back to where the member stopped, and
 * every page turn is saved as their place in the ebook. Other formats can only be downloaded.
 */
export function BookReaderPage() {
  const { t } = useTranslation()
  const { key = '' } = useParams()
  const [params] = useSearchParams()
  const library = useLibraryBook(key)
  const details = library.data ?? null
  const ebooks = details?.files.filter((file) => file.format === 'ebook') ?? []
  const progress = details?.book.progress.find((item) => item.format === 'ebook') ?? null
  const wanted = params.get('file') ?? progress?.fileId ?? null
  const file =
    ebooks.find((item) => item.id === wanted) ??
    ebooks.find((item) => item.fileFormat === 'epub') ??
    ebooks.find((item) => item.fileFormat === 'pdf') ??
    ebooks[0] ??
    null
  const save = useSaveBookProgress(key, 'ebook')
  const saveProgress = save.mutate
  const [place, setPlace] = useState<ReaderPlace | null>(null)

  // A page turn is saved once the member pauses on a page, and when they leave the reader.
  const pending = useRef<ReaderPlace | null>(null)
  const flush = useCallback(() => {
    const next = pending.current
    if (!next || !file) return
    pending.current = null
    saveProgress({ fileId: file.id, ...next })
  }, [file, saveProgress])
  useEffect(() => {
    if (!place) return
    pending.current = place
    const timer = window.setTimeout(flush, SAVE_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [place, flush])
  useEffect(() => () => flush(), [flush])

  const start = progress && file && progress.fileId === file.id ? progress : null
  const title = details?.book.title ?? ''

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ground text-ink">
      <header className="flex h-14 shrink-0 items-center gap-3 border-line border-b px-3 sm:px-5">
        <Link
          to={bookPath(key)}
          aria-label={t('back')}
          className="grid size-9 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-glass hover:text-ink"
        >
          <ArrowLeft className="size-[18px]" strokeWidth={1.8} />
        </Link>
        <div className="min-w-0 flex-1">
          <b className="block truncate font-semibold text-[15px]">{title}</b>
          {place?.chapter ? <small className="block truncate text-[12px] text-ink-3">{place.chapter}</small> : null}
        </div>
        {place ? (
          <span className="shrink-0 text-[13px] text-ink-3 tabular-nums" data-testid="reader-percent">
            {Math.round(place.fraction * 100)}%
          </span>
        ) : null}
        {file ? (
          <a
            href={file.downloadUrl}
            aria-label={t('bookDownloadFormat', { format: file.fileFormat.toUpperCase() })}
            title={t('bookDownloadFormat', { format: file.fileFormat.toUpperCase() })}
            className="grid size-9 shrink-0 place-items-center rounded-[9px] text-ink-2 hover:bg-glass hover:text-ink"
          >
            <Download className="size-[18px]" />
          </a>
        ) : null}
      </header>
      <div className="relative min-h-0 flex-1">
        {library.isPending ? <Skeleton className="absolute inset-8 rounded-xl bg-glass" /> : null}
        {library.data === null || (details && !file) ? <EmptyList>{t('bookNoEbook')}</EmptyList> : null}
        {file?.fileFormat === 'epub' ? (
          <EpubReader key={file.id} file={file} start={start} onPlace={setPlace} />
        ) : file?.fileFormat === 'pdf' ? (
          <PdfReader key={file.id} file={file} start={start} onPlace={setPlace} />
        ) : file ? (
          <EmptyList
            action={
              <a href={file.downloadUrl} className="font-semibold text-[14px] text-ink underline">
                {t('bookDownloadFormat', { format: file.fileFormat.toUpperCase() })}
              </a>
            }
          >
            {t('bookCannotReadFormat', { format: file.fileFormat.toUpperCase() })}
          </EmptyList>
        ) : null}
      </div>
    </div>
  )
}

interface ReaderProps {
  file: LibraryBookFile
  start: BookProgress | null
  onPlace: (place: ReaderPlace) => void
}

/** The book's own pages in the app's theme colours, at the member's text size. */
function bookStyles(fontSize: number): string {
  const style = getComputedStyle(document.documentElement)
  const ink = style.getPropertyValue('--ink').trim()
  const link = style.getPropertyValue('--brand').trim()
  // The book's frame must share the page's color scheme, or the browser paints it opaque white.
  const scheme = style.colorScheme || 'normal'
  return `html { color-scheme: ${scheme}; font-size: ${fontSize}% !important; }
body { color: ${ink} !important; background: transparent !important; }
a, a:any-link { color: ${link} !important; }`
}

const MARKUP_TYPES = new Set(['application/xhtml+xml', 'text/html', 'image/svg+xml'])
/** Placed first in every page of the book, so none of its scripts runs. */
const NO_SCRIPTS = "script-src 'none'; object-src 'none'"

/**
 * Books come from the open internet, and foliate-js shows each page in a frame of this origin that
 * may run scripts. The reader loads none of the book's script files, and every page it shows
 * carries a policy that blocks scripts and is stripped of them and of inline handlers.
 */
function keepBookScriptsOut(book: FoliateBook) {
  const target = book.transformTarget
  if (!target) return
  target.addEventListener('load', (event) => {
    const detail = (event as CustomEvent<FoliateLoadDetail>).detail
    if (detail.isScript) detail.allow = false
  })
  target.addEventListener('data', (event) => {
    const detail = (event as CustomEvent<FoliateDataDetail>).detail
    if (!MARKUP_TYPES.has(detail.type)) return
    const type = detail.type as DOMParserSupportedType
    detail.data = Promise.resolve(detail.data).then((data) =>
      typeof data === 'string' ? withoutScripts(data, type) : data,
    )
  })
}

/** A page of the book with its scripts, inline handlers and `javascript:` links taken out. */
export function withoutScripts(markup: string, type: DOMParserSupportedType): string {
  const doc = new DOMParser().parseFromString(markup, type)
  for (const script of Array.from(doc.querySelectorAll('script'))) script.remove()
  for (const element of Array.from(doc.querySelectorAll('*'))) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase()
      const value = attribute.value.trim().toLowerCase()
      if (name.startsWith('on') || value.startsWith('javascript:')) element.removeAttributeNode(attribute)
    }
  }
  const root = doc.documentElement
  if (type !== 'image/svg+xml' && root) {
    const namespace = root.namespaceURI
    let head: Element | null = doc.querySelector('head')
    if (!head) {
      head = doc.createElementNS(namespace, 'head')
      root.prepend(head)
    }
    const policy = doc.createElementNS(namespace, 'meta')
    policy.setAttribute('http-equiv', 'Content-Security-Policy')
    policy.setAttribute('content', NO_SCRIPTS)
    head.prepend(policy)
  }
  return new XMLSerializer().serializeToString(doc)
}

function EpubReader({ file, start, onPlace }: ReaderProps) {
  const { t } = useTranslation()
  const frame = useRef<HTMLDivElement | null>(null)
  const reader = useRef<FoliateView | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [fontSize, setFontSize] = useState<(typeof FONT_SIZES)[number]>(100)
  const startCfi = useRef(start?.location ?? null)
  const report = useRef(onPlace)
  report.current = onPlace
  const size = useRef(fontSize)
  size.current = fontSize
  const onArrow = useCallback((event: KeyboardEvent) => {
    if (event.key === 'ArrowRight') void reader.current?.goRight()
    if (event.key === 'ArrowLeft') void reader.current?.goLeft()
  }, [])

  useEffect(() => {
    let cancelled = false
    let view: FoliateView | null = null
    async function open() {
      const element = frame.current
      if (!element) return
      const [{ makeBook }, response] = await Promise.all([
        import('foliate-js/view.js'),
        fetch(file.contentUrl, { credentials: 'include' }),
      ])
      if (!response.ok) throw new Error(`EPUB ${response.status}`)
      const data = await response.blob()
      if (cancelled) return
      const book = await makeBook(new File([data], file.fileName, { type: 'application/epub+zip' }))
      if (cancelled) return
      keepBookScriptsOut(book)
      view = document.createElement('foliate-view') as FoliateView
      view.className = 'block size-full'
      element.append(view)
      view.addEventListener('relocate', (event) => {
        const place = (event as CustomEvent<FoliateLocation>).detail
        report.current({
          location: place.cfi,
          fraction: place.fraction ?? 0,
          chapter: place.tocItem?.label?.trim() || null,
        })
      })
      // Arrow keys pressed while the book's own page has focus turn its pages too.
      view.addEventListener('load', (event) => {
        const { doc } = (event as CustomEvent<{ doc: Document }>).detail
        doc.addEventListener('keydown', onArrow)
      })
      await view.open(book)
      if (cancelled) return
      reader.current = view
      view.renderer.setAttribute('flow', 'paginated')
      view.renderer.setAttribute('max-column-count', '2')
      view.renderer.setStyles(bookStyles(size.current))
      // A saved place that no longer resolves (another edition of the file, say) opens the book at its start.
      const cfi = startCfi.current
      const saved = cfi && (view.resolveNavigation(cfi)?.index ?? -1) >= 0 ? cfi : null
      await view.init({ lastLocation: saved }).catch(() => view?.init({ showTextStart: false }))
      if (!cancelled) setState('ready')
    }
    open().catch(() => {
      if (!cancelled) setState('failed')
    })
    return () => {
      cancelled = true
      reader.current = null
      view?.close()
      view?.remove()
    }
  }, [file.contentUrl, file.fileName, onArrow])

  useEffect(() => {
    reader.current?.renderer.setStyles(bookStyles(fontSize))
  }, [fontSize])

  useEffect(() => {
    window.addEventListener('keydown', onArrow)
    return () => window.removeEventListener('keydown', onArrow)
  }, [onArrow])

  const step = FONT_SIZES.indexOf(fontSize)
  return (
    <>
      <div ref={frame} data-testid="epub-view" className="absolute inset-x-12 inset-y-6 sm:inset-x-20" />
      {state === 'loading' ? <Skeleton className="absolute inset-8 rounded-xl bg-glass" /> : null}
      {state === 'failed' ? <EmptyList>{t('bookReaderFailed')}</EmptyList> : null}
      <PageButton side="prev" label={t('bookPreviousPage')} onClick={() => void reader.current?.goLeft()} />
      <PageButton side="next" label={t('bookNextPage')} onClick={() => void reader.current?.goRight()} />
      <div className="absolute right-3 bottom-3 flex gap-1 rounded-[10px] bg-glass p-1 backdrop-blur">
        <button
          type="button"
          aria-label={t('bookSmallerText')}
          disabled={step <= 0}
          onClick={() => setFontSize(FONT_SIZES[Math.max(0, step - 1)])}
          className="grid size-8 place-items-center rounded-lg text-ink-2 hover:text-ink disabled:opacity-40"
        >
          <Minus className="size-4" />
        </button>
        <button
          type="button"
          aria-label={t('bookLargerText')}
          disabled={step >= FONT_SIZES.length - 1}
          onClick={() => setFontSize(FONT_SIZES[Math.min(FONT_SIZES.length - 1, step + 1)])}
          className="grid size-8 place-items-center rounded-lg text-ink-2 hover:text-ink disabled:opacity-40"
        >
          <Plus className="size-4" />
        </button>
      </div>
    </>
  )
}

/** A PDF page by page, fitted to the window; the place is `page:<n>`. */
function PdfReader({ file, start, onPlace }: ReaderProps) {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const frame = useRef<HTMLDivElement | null>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [page, setPage] = useState(() => pageOf(start?.location))
  const report = useRef(onPlace)
  report.current = onPlace

  useEffect(() => {
    let cancelled = false
    let destroy: (() => void) | null = null
    async function open() {
      const pdfjs = await import('pdfjs-dist')
      const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default
      const task = pdfjs.getDocument({ url: file.contentUrl, withCredentials: true })
      destroy = () => void task.destroy()
      const loaded = await task.promise
      if (!cancelled) setDoc(loaded)
    }
    open().catch(() => {
      if (!cancelled) setState('failed')
    })
    return () => {
      cancelled = true
      destroy?.()
    }
  }, [file.contentUrl])

  useEffect(() => {
    if (!doc) return
    const target = Math.min(Math.max(1, page), doc.numPages)
    let cancelled = false
    let cancelRender: (() => void) | null = null
    async function render() {
      const element = canvas.current
      const box = frame.current
      if (!element || !box) return
      const pdfPage = await doc?.getPage(target)
      if (!pdfPage || cancelled) return
      const base = pdfPage.getViewport({ scale: 1 })
      const scale = Math.min(box.clientWidth / base.width, box.clientHeight / base.height)
      const viewport = pdfPage.getViewport({ scale })
      const ratio = window.devicePixelRatio || 1
      element.width = Math.floor(viewport.width * ratio)
      element.height = Math.floor(viewport.height * ratio)
      element.style.width = `${Math.floor(viewport.width)}px`
      element.style.height = `${Math.floor(viewport.height)}px`
      const task = pdfPage.render({
        canvas: element,
        viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      })
      cancelRender = () => task.cancel()
      await task.promise
      if (cancelled) return
      setState('ready')
      report.current({
        location: `page:${target}`,
        fraction: doc ? target / doc.numPages : 0,
        chapter: t('bookPageOf', { page: target, count: doc?.numPages ?? 0 }),
      })
    }
    render().catch(() => undefined)
    return () => {
      cancelled = true
      cancelRender?.()
    }
  }, [doc, page, t])

  const turn = useCallback(
    (delta: number) => setPage((current) => Math.min(Math.max(1, current + delta), doc?.numPages ?? current)),
    [doc],
  )
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'ArrowRight') turn(1)
      if (event.key === 'ArrowLeft') turn(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [turn])

  return (
    <>
      <div ref={frame} className="absolute inset-x-12 inset-y-4 grid place-items-center sm:inset-x-20">
        <canvas ref={canvas} data-testid="pdf-page" className="rounded shadow-[0_12px_40px_var(--shadow)]" />
      </div>
      {state === 'loading' ? <Skeleton className="absolute inset-8 rounded-xl bg-glass" /> : null}
      {state === 'failed' ? <EmptyList>{t('bookReaderFailed')}</EmptyList> : null}
      <PageButton side="prev" label={t('bookPreviousPage')} onClick={() => turn(-1)} />
      <PageButton side="next" label={t('bookNextPage')} onClick={() => turn(1)} />
    </>
  )
}

/** The page a saved `page:<n>` names; the first page otherwise. */
export function pageOf(location: string | undefined): number {
  const match = location?.match(/^page:(\d+)$/)
  return match ? Math.max(1, Number(match[1])) : 1
}

function PageButton({ side, label, onClick }: { side: 'prev' | 'next'; label: string; onClick: () => void }) {
  const Icon = side === 'prev' ? ChevronLeft : ChevronRight
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full text-ink-3 transition-colors hover:bg-glass hover:text-ink',
        side === 'prev' ? 'left-1 sm:left-4' : 'right-1 sm:right-4',
      )}
    >
      <Icon className="size-6" />
    </button>
  )
}
