/** The part of foliate-js (pinned from GitHub; it ships no types) that the book reader drives. */
declare module 'foliate-js/view.js' {
  export interface FoliateTocItem {
    label: string
    href: string
    subitems?: FoliateTocItem[] | null
  }

  /** Where the reader stands after a page turn. */
  export interface FoliateLocation {
    cfi: string
    /** How far through the whole book, 0 to 1. */
    fraction: number
    tocItem?: FoliateTocItem | null
  }

  /** A resource the book is about to load; `allow = false` keeps it out. */
  export interface FoliateLoadDetail {
    type: string
    isScript: boolean
    allow: boolean | Promise<boolean>
  }

  /** A loaded resource on its way into the reader's frame, which a listener may rewrite. */
  export interface FoliateDataDetail {
    data: string | Blob | Promise<string | Blob>
    type: string
    readonly name: string
  }

  /** One part of the book the renderer shows in a frame: `load` gives the address of its page. */
  export interface FoliateSection {
    load?(): string | null | Promise<string | null>
    unload?(): void
  }

  export interface FoliateBook {
    /** Fires `load` (FoliateLoadDetail) and `data` (FoliateDataDetail) for every resource. */
    transformTarget?: EventTarget
    sections?: FoliateSection[]
    toc?: FoliateTocItem[]
    dir?: string
  }

  export interface FoliateSearchMatch {
    cfi: string
    excerpt: { pre: string; match: string; post: string }
  }

  /** What `search` yields: how far it has got, the matches in one section, and `done` at the end. */
  export type FoliateSearchEvent =
    | 'done'
    | { progress: number }
    | { label: string; subitems: FoliateSearchMatch[] }
    | FoliateSearchMatch

  export interface FoliatePaginator extends HTMLElement {
    /** Only the reflowing renderer has it; a fixed-layout book (a comic) keeps its own look. */
    setStyles?(styles: string): void
  }

  /** A mark drawn over the text, keyed by the CFI range it covers. */
  export interface FoliateAnnotation {
    value: string
    [key: string]: unknown
  }

  /** Asks the app how to draw an annotation once its section is on screen. */
  export interface FoliateDrawDetail {
    draw(
      func: (rects: DOMRectList | DOMRect[], options?: Record<string, unknown>) => SVGElement,
      options?: Record<string, unknown>,
    ): void
    annotation: FoliateAnnotation
    doc: Document
    range: Range
  }

  /** The member clicked on an annotation in the text. */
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
    /** Draws the annotation now if its section is on screen; `create-overlay` asks again when one opens. */
    addAnnotation(annotation: FoliateAnnotation): Promise<{ index: number; label: string } | undefined>
    deleteAnnotation(annotation: FoliateAnnotation): Promise<unknown>
    /** The CFI of a range in the section at `index`. */
    getCFI(index: number, range?: Range): string
    deselect(): void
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

  /** The note a footnote link points at, shown in a view of its own. */
  export interface FoliateFootnoteRender {
    view: FoliateView
    href: string
  }

  /** Turns a click on a footnote link (the view's `link` event) into the note, rendered on its own. */
  export class FootnoteHandler extends EventTarget {
    handle(book: FoliateBook, event: Event): Promise<void> | undefined
  }
}

declare module 'foliate-js/overlayer.js' {
  /** The SVG layer over a section's page that annotations are drawn on. */
  // biome-ignore lint/complexity/noStaticOnlyClass: it declares the library's class, whose instances the view makes
  export class Overlayer {
    static highlight(rects: DOMRectList | DOMRect[], options?: { color?: string }): SVGElement
    static underline(rects: DOMRectList | DOMRect[], options?: { color?: string; width?: number }): SVGElement
  }
}

declare module 'foliate-js/epubcfi.js' {
  /** Orders two CFIs by where they are in the book. */
  export function compare(a: string, b: string): number
}
