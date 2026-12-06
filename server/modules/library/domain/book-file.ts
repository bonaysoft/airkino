// Placing an archived file of a book download (R17). A book request asks for an ebook or an
// audiobook; its download brings ebook files (EPUB, PDF…) or audio parts (one M4B, or one MP3
// per chapter). Each kept file is filed under its book with its format, and an audio part with
// its order and chapter name, read from its path.

import type { BookFormat } from '@shared/types/library'
import { readTrackPosition, readTrackTitle } from './music-file'

const EBOOK_EXTENSIONS = new Set(['epub', 'pdf', 'mobi', 'azw3', 'azw', 'fb2', 'fbz', 'djvu', 'cbz'])
const AUDIOBOOK_EXTENSIONS = new Set(['m4b', 'm4a', 'mp3', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav'])

/** Where a file sits in its book. */
export interface BookFilePlacement {
  format: BookFormat
  fileFormat: string
  /** An audio part's order in the book (`disc * 1000 + number`); null for an ebook file or an unnumbered part. */
  partNumber: number | null
  title: string
}

/**
 * Places a file of a book download, or null for a file the book does not keep (a cover, a cue
 * sheet, or an audio file of an ebook request). An ebook request keeps only ebook files; an
 * audiobook request only audio.
 */
export function placeBookFile(path: string, requested: BookFormat): BookFilePlacement | null {
  const fileName = path.replaceAll('\\', '/').split('/').at(-1) ?? path
  const extension = extensionOf(fileName)
  if (requested === 'ebook') {
    if (!EBOOK_EXTENSIONS.has(extension)) return null
    return { format: 'ebook', fileFormat: extension, partNumber: null, title: stem(fileName) }
  }
  if (!AUDIOBOOK_EXTENSIONS.has(extension)) return null
  return {
    format: 'audiobook',
    fileFormat: extension,
    partNumber: readPartNumber(path),
    title: readPartTitle(fileName),
  }
}

/** The order an audio part's path names: `CD2/03 - …`, `03. …`, `第12章 …`, `Chapter 12`, `Part 3`. */
export function readPartNumber(path: string): number | null {
  const fileName = path.replaceAll('\\', '/').split('/').at(-1) ?? path
  const named = stem(fileName).match(
    /(?:第\s*(\d{1,4})\s*[章回集节部卷])|(?:\b(?:chapter|ch|part|pt)[\s._-]*(\d{1,4})\b)/i,
  )
  const position = readTrackPosition(path)
  if (position) return (position.discNumber ?? 0) * 1000 + position.trackNumber
  if (named) return Number(named[1] ?? named[2])
  return null
}

/** A part's chapter name: its file name without the leading number or the extension. */
export function readPartTitle(fileName: string): string {
  return readTrackTitle(fileName) || stem(fileName)
}

/** Orders a book's audio parts: by their number, then by their path, so unnumbered parts keep the release's order. */
export function compareParts(
  a: { partNumber: number | null; objectKey: string },
  b: { partNumber: number | null; objectKey: string },
): number {
  if (a.partNumber !== null && b.partNumber !== null && a.partNumber !== b.partNumber) {
    return a.partNumber - b.partNumber
  }
  return a.objectKey.localeCompare(b.objectKey, undefined, { numeric: true })
}

function stem(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}
