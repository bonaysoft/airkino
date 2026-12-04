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
