import type { BookFormat } from '@shared/types/library'
import type { StorageDirectories } from '@shared/types/storage'
import { readTrackPosition, readTrackTitle } from './music-file'
import { extensionOf, fileNameOf, foldersBelow, isInsideDirectory, stemOf } from './scan-path'

const EBOOK_EXTENSIONS = new Set(['epub', 'pdf', 'mobi', 'azw3', 'azw', 'fb2', 'fbz', 'djvu', 'cbz'])
const AUDIOBOOK_ONLY_EXTENSIONS = new Set(['m4b'])
const AUDIOBOOK_EXTENSIONS = new Set(['m4b', 'm4a', 'mp3', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav'])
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

export function isBookChapter(fileName: string): boolean {
  const stem = stemOf(fileNameOf(fileName))
    .normalize('NFKC')
    .replace(/\s*\[(?:ISBN[\s:-]*)?[\dX-]{10,17}\]$/iu, '')
    .trim()
  if (/^\d{1,3}$|^0\d{3}$/u.test(stem)) return true
  const numbered = stem.match(/^(\d{1,4})[\s._–—-]+(.+)$/u)
  const label = numbered?.[2] ?? stem
  const explicit = label.match(/^(?:(?:track|disc|disk|cd|part|pt|chapter|ch)[\s._-]*|第)(\d+)/iu)
  if (numbered && explicit && Number(numbered[1]) !== Number(explicit[1])) return false
  if (/\s+--\s+/u.test(label)) return false
  return (
    /^(?:track|disc|disk|cd|part|pt)[\s._-]*\d{1,4}(?:\s+of\s+\d{1,4})?$/iu.test(label) ||
    /^(?:chapter|ch)[\s._-]*\d{1,4}(?=$|[\s._:–—-])/iu.test(label) ||
    /^第[\d零〇一二三四五六七八九十百千两兩]+[章節节回集]/u.test(label)
  )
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
