import type { BookFormat, StorageScanFileGuess } from '@shared/types/library'
import type { StorageDirectories } from '@shared/types/storage'
import { readTrackPosition, readTrackTitle } from './music-file'
import { normalizeTitle } from './scan-match'
import {
  extensionOf,
  fileNameOf,
  foldersBelow,
  isInsideDirectory,
  readNamedTitle,
  splitDashed,
  stemOf,
  stripLeadingDirectory,
} from './scan-path'

const EBOOK_EXTENSIONS = new Set(['epub', 'pdf', 'mobi', 'azw3', 'azw', 'fb2', 'fbz', 'djvu', 'cbz'])
const AUDIOBOOK_ONLY_EXTENSIONS = new Set(['m4b'])
const AUDIOBOOK_EXTENSIONS = new Set(['m4b', 'm4a', 'mp3', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav'])
const BOOK_SHELF_FOLDER = /^(?:books?|ebooks?|audiobooks?|图书|电子书|有声书)$/iu
const AUDIOBOOK_FOLDER = /^(?:audiobooks?|有声书)$/iu

export interface BookFilePlacement {
  format: BookFormat
  fileFormat: string
  partNumber: number | null
  title: string
}

export function placeBookFile(path: string, requested: BookFormat): BookFilePlacement | null {
  const fileName = path.replaceAll('\\', '/').split('/').at(-1) ?? path
  const extension = extensionOf(fileName)
  if (requested === 'ebook') {
    if (!EBOOK_EXTENSIONS.has(extension)) return null
    return { format: 'ebook', fileFormat: extension, partNumber: null, title: stemOf(fileName) }
  }
  if (!AUDIOBOOK_EXTENSIONS.has(extension)) return null
  return {
    format: 'audiobook',
    fileFormat: extension,
    partNumber: readPartNumber(path),
    title: readPartTitle(fileName),
  }
}

export function bookFileNamesItsFolders(path: string, requested: BookFormat): boolean {
  if (requested === 'ebook') return namesItsFolders(path, [stemOf(fileNameOf(path))])
  return namesItsFolders(path, titleParts(fileNameOf(path)))
}

const POSITION_ONLY = /^(?:(?:track|disc|disk|cd|part|pt|chapter|ch)?\d{1,4}(?:of\d{1,4})?|第\d{1,4}[章回集节部卷])$/u

function namesItsFolders(path: string, names: readonly string[]): boolean {
  const wanted = names
    .map((name) => normalizeTitle(name))
    .filter((name) => name.length > 0 && !POSITION_ONLY.test(name.replaceAll(' ', '')))
  if (wanted.length === 0) return true
  const folders = foldersBelow(path, '')
    .slice(-2)
    .map((folder) => normalizeTitle(readNamedTitle(folder).title))
  return wanted.some((name) => folders.some((folder) => namesFolder(name, folder)))
}

function namesFolder(name: string, folder: string): boolean {
  if (!folder) return false
  if (name === folder) return true
  return Math.min(name.length, folder.length) >= 4 && (name.includes(folder) || folder.includes(name))
}

function titleParts(fileName: string): string[] {
  const name = stemOf(fileName)
  const parts = name.split(/\s+(?:--|—|–)\s+/u).map((part) => part.trim())
  return parts.length > 1 ? parts : []
}

export function readPartNumber(path: string): number | null {
  const fileName = path.replaceAll('\\', '/').split('/').at(-1) ?? path
  const named = stemOf(fileName).match(
    /(?:第\s*(\d{1,4})\s*[章回集节部卷])|(?:\b(?:chapter|ch|part|pt)[\s._-]*(\d{1,4})\b)/i,
  )
  const position = readTrackPosition(path)
  if (position) return (position.discNumber ?? 0) * 1000 + position.trackNumber
  if (named) return Number(named[1] ?? named[2])
  return null
}

export function readPartTitle(fileName: string): string {
  return readTrackTitle(fileName) || stemOf(fileName)
}

export function compareParts(
  a: { partNumber: number | null; objectKey: string },
  b: { partNumber: number | null; objectKey: string },
): number {
  if (a.partNumber !== null && b.partNumber !== null && a.partNumber !== b.partNumber) {
    return a.partNumber - b.partNumber
  }
  return a.objectKey.localeCompare(b.objectKey, undefined, { numeric: true })
}

export function isEbookFile(path: string): boolean {
  return EBOOK_EXTENSIONS.has(extensionOf(fileNameOf(path)))
}

export function isAudiobookFile(path: string, root: string, directories?: StorageDirectories | null): boolean {
  const extension = extensionOf(fileNameOf(path))
  if (AUDIOBOOK_ONLY_EXTENSIONS.has(extension)) return true
  if (!AUDIOBOOK_EXTENSIONS.has(extension)) return false
  const folders = foldersBelow(path, root)
  if (isInsideDirectory(folders, directories?.audiobook)) return true
  if (isInsideDirectory(folders, directories?.music)) return false
  return folders.some((folder) => AUDIOBOOK_FOLDER.test(folder))
}

export function scannedBookFormat(path: string): BookFormat | null {
  const extension = extensionOf(fileNameOf(path))
  if (EBOOK_EXTENSIONS.has(extension)) return 'ebook'
  return AUDIOBOOK_EXTENSIONS.has(extension) ? 'audiobook' : null
}

export function readBookGuess(
  path: string,
  root: string,
  directories?: StorageDirectories | null,
): StorageScanFileGuess {
  const folders = foldersBelow(path, root)
  const stripped = stripLeadingDirectory(folders, [directories?.ebook, directories?.audiobook])
  if (!stripped && folders[0] && BOOK_SHELF_FOLDER.test(folders[0])) folders.shift()
  const audiobook = scannedBookFormat(path) === 'audiobook'
  const name = audiobook ? folders.at(-1) || stemOf(fileNameOf(path)) : stemOf(fileNameOf(path))
  const named = readNamedTitle(name.replace(ISBN_TEXT, ' '))
  const dashed = splitDashed(named.title) ?? splitAttributed(named.title)
  const outer = audiobook ? folders.at(-2) : undefined
  return {
    title: dashed ? dashed[0] : named.title,
    creator: dashed ? dashed[1] : outer ? readNamedTitle(outer).title || null : null,
    year: named.year,
    seasonNumber: null,
    episodeNumber: null,
  }
}

const ISBN_TEXT = /(?:isbn[\s:_-]*)?(?<!\d)(?:97[89][\s-]?)?\d(?:[\s-]?\d){8}[\s-]?[\dX](?![\dX])/giu

const ATTRIBUTED = /^(.+?)\s+by\s+((?:[A-Z][\p{L}.'-]*)(?:\s+[A-Z][\p{L}.'-]*)+|[\p{Script=Han}]{2,4})$/u

function splitAttributed(name: string): [string, string] | null {
  const match = name.match(ATTRIBUTED)
  return match ? [match[1], match[2]] : null
}

export function readIsbn(path: string): string | null {
  for (const found of path.matchAll(ISBN_TEXT)) {
    const digits = found[0]
      .replace(/^isbn[\s:_-]*/iu, '')
      .replace(/[\s-]/gu, '')
      .toUpperCase()
    if (digits.length === 13 && /^97[89]\d{10}$/u.test(digits) && isbn13Valid(digits)) return digits
    if (digits.length === 10 && /^\d{9}[\dX]$/u.test(digits) && isbn10Valid(digits)) {
      const body = `978${digits.slice(0, 9)}`
      return body + isbn13Check(body)
    }
  }
  return null
}

function isbn13Check(body: string): string {
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0)
  return String((10 - (sum % 10)) % 10)
}

function isbn13Valid(digits: string): boolean {
  return isbn13Check(digits.slice(0, 12)) === digits[12]
}

function isbn10Valid(digits: string): boolean {
  const sum = [...digits].reduce(
    (total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index),
    0,
  )
  return sum % 11 === 0
}
