/** The part of foliate-js (pinned from GitHub; it ships no types) that the book reader drives. */
declare module 'foliate-js/view.js' {
  interface FoliateTocItem {
    label: string
    href: string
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

  export interface FoliateBook {
    /** Fires `load` (FoliateLoadDetail) and `data` (FoliateDataDetail) for every resource. */
    transformTarget?: EventTarget
  }

  export interface FoliatePaginator extends HTMLElement {
    setStyles(styles: string): void
  }

  export interface FoliateView extends HTMLElement {
    renderer: FoliatePaginator
    open(book: FoliateBook): Promise<void>
    init(options: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>
    resolveNavigation(target: string): { index: number } | undefined
    prev(): Promise<void>
    next(): Promise<void>
    goLeft(): Promise<void>
    goRight(): Promise<void>
    close(): void
  }

  export function makeBook(file: Blob): Promise<FoliateBook>
}
