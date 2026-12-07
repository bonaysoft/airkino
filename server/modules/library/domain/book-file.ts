import type { BookFormat } from '@shared/types/library'
import { readTrackPosition, readTrackTitle } from './music-file'

const EBOOK_EXTENSIONS = new Set(['epub', 'pdf', 'mobi', 'azw3', 'azw', 'fb2', 'fbz', 'djvu', 'cbz'])
const AUDIOBOOK_EXTENSIONS = new Set(['m4b', 'm4a', 'mp3', 'aac', 'ogg', 'oga', 'opus', 'flac', 'wav'])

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

export function readPartTitle(fileName: string): string {
  return readTrackTitle(fileName) || stem(fileName)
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

function stem(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}
