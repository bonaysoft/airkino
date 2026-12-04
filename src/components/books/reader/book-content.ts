import type { FoliateBook, FoliateDataDetail, FoliateLoadDetail } from 'foliate-js/view.js'
import type { ReaderPrefs } from './reader-prefs'

const MARKUP_TYPES = new Set(['application/xhtml+xml', 'text/html', 'image/svg+xml'])
/** Placed first in every page of the book, so none of its scripts runs. */
const NO_SCRIPTS = "script-src 'none'; object-src 'none'"

/**
 * Books come from the open internet, and foliate-js shows each page in a frame of this origin that
 * may run scripts. The reader loads none of the book's script files, and every page it shows
 * carries a policy that blocks scripts and is stripped of them and of inline handlers.
 */
export function keepBookScriptsOut(book: FoliateBook) {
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

const FONT_FAMILIES: Record<Exclude<ReaderPrefs['font'], 'book'>, string> = {
  serif: "'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', Georgia, serif",
  sans: "system-ui, -apple-system, 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif",
}

/** The book's own pages in the app's theme colours, set the way the member likes to read. */
export function bookStyles(prefs: ReaderPrefs): string {
  const style = getComputedStyle(document.documentElement)
  const ink = style.getPropertyValue('--ink').trim()
  const link = style.getPropertyValue('--brand').trim()
  // The book's frame must share the page's color scheme, or the browser paints it opaque white.
  const scheme = style.colorScheme || 'normal'
  const font =
    prefs.font === 'book'
      ? ''
      : `body, p, li, blockquote, dd, div, span, h1, h2, h3, h4, h5, h6 { font-family: ${FONT_FAMILIES[prefs.font]} !important; }`
  return `@namespace epub "http://www.idpf.org/2007/ops";
html { color-scheme: ${scheme}; font-size: ${prefs.fontSize}% !important; }
body { color: ${ink} !important; background: transparent !important; }
a, a:any-link { color: ${link} !important; }
p, li, blockquote, dd { line-height: ${prefs.lineHeight} !important; hyphens: auto; widows: 2; orphans: 2; }
pre { white-space: pre-wrap !important; }
${font}
aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }`
}
