import { normalizeTitle } from '@shared/media-names'
import type { BookFormat } from '@shared/types/library'
import type { StorageDirectories } from '@shared/types/storage'
import { readTrackPosition, readTrackTitle } from './music-file'
import { extensionOf, fileNameOf, foldersBelow, isInsideDirectory, readNamedTitle, stemOf } from './scan-path'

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
