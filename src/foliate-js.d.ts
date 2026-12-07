declare module 'foliate-js/view.js' {
  export interface FoliateTocItem {
    label: string
    href: string
    subitems?: FoliateTocItem[] | null
  }

  export interface FoliateLocation {
    cfi: string
    fraction: number
    tocItem?: FoliateTocItem | null
  }

  export interface FoliateLoadDetail {
    type: string
    isScript: boolean
    allow: boolean | Promise<boolean>
  }

  export interface FoliateDataDetail {
    data: string | Blob | Promise<string | Blob>
    type: string
    readonly name: string
  }

  export interface FoliateSection {
    load?(): string | null | Promise<string | null>
    unload?(): void
  }

  export interface FoliateBook {
    transformTarget?: EventTarget
    sections?: FoliateSection[]
    toc?: FoliateTocItem[]
    dir?: string
  }

  export interface FoliateSearchMatch {
    cfi: string
    excerpt: { pre: string; match: string; post: string }
  }

  export type FoliateSearchEvent =
    | 'done'
    | { progress: number }
    | { label: string; subitems: FoliateSearchMatch[] }
    | FoliateSearchMatch

  export interface FoliatePaginator extends HTMLElement {
    setStyles?(styles: string): void
    scrollToAnchor?(anchor: Range, select?: boolean): Promise<void>
    getContents?(): Array<{ doc: Document; index: number }>
    nextSection?(): Promise<void>
  }

  export interface FoliateTTS {
    doc: Document
    start(): string | undefined
    resume(): string | undefined
    next(paused?: boolean): string | undefined
    prev(paused?: boolean): string | undefined
    from(range: Range): string | undefined
    setMark(mark: string): void
  }

  export interface FoliateAnnotation {
    value: string
    [key: string]: unknown
  }

  export interface FoliateDrawDetail {
    draw(
      func: (rects: DOMRectList | DOMRect[], options?: Record<string, unknown>) => SVGElement,
      options?: Record<string, unknown>,
    ): void
    annotation: FoliateAnnotation
    doc: Document
    range: Range
  }

  export interface FoliateShowAnnotationDetail {
    value: string
    index: number
    range: Range
  }

  export interface FoliateView extends HTMLElement {
    book: FoliateBook
    renderer: FoliatePaginator
    isFixedLayout: boolean
    open(book: FoliateBook): Promise<void>
    init(options: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>
    resolveNavigation(target: string): { index: number } | undefined
    goTo(target: string | number): Promise<unknown>
    goToFraction(fraction: number): Promise<void>
    getSectionFractions(): number[]
    search(options: {
      query: string
      drawOptions?: { color?: string; width?: number; radius?: number; padding?: number }
    }): AsyncGenerator<FoliateSearchEvent>
    clearSearch(): void
    addAnnotation(annotation: FoliateAnnotation): Promise<{ index: number; label: string } | undefined>
    deleteAnnotation(annotation: FoliateAnnotation): Promise<unknown>
    getCFI(index: number, range?: Range): string
    deselect(): void
    initTTS(granularity?: 'word' | 'sentence', highlight?: (range: Range) => void): Promise<void>
    tts?: FoliateTTS
    lastLocation?: { range?: Range | null } | null
    prev(): Promise<void>
    next(): Promise<void>
    goLeft(): Promise<void>
    goRight(): Promise<void>
    close(): void
  }

  export function makeBook(file: Blob): Promise<FoliateBook>
}

declare module 'foliate-js/footnotes.js' {
  import type { FoliateBook, FoliateView } from 'foliate-js/view.js'

  export interface FoliateFootnoteRender {
    view: FoliateView
    href: string
  }

  export class FootnoteHandler extends EventTarget {
    handle(book: FoliateBook, event: Event): Promise<void> | undefined
  }
}

declare module 'foliate-js/overlayer.js' {
  // biome-ignore lint/complexity/noStaticOnlyClass: it declares the library's class, whose instances the view makes
  export class Overlayer {
    static highlight(rects: DOMRectList | DOMRect[], options?: { color?: string }): SVGElement
    static underline(rects: DOMRectList | DOMRect[], options?: { color?: string; width?: number }): SVGElement
  }
}

declare module 'foliate-js/epubcfi.js' {
  export function compare(a: string, b: string): number
}
