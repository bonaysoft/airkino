// Where a finished download's files go in storage. The agent reports what it
// downloaded; this decides which files are kept and the path each one gets.

import { readEpisode } from '@server/kernel/domain/media-file'
import { releaseSeasons } from '@shared/release-season'

/** A file the agent downloaded, as it reported it. */
export interface DownloadedFile {
  /** The file's path inside the download, with `/` separators. */
  path: string
  sizeBytes: number
  /** The file's position in its torrent's info dictionary; null when not a torrent. */
  fileIdx: number | null
}

/** What the download is for, which decides the layout of its files. */
export type ArchiveSubject =
  | { kind: 'movie'; title: string; year: number | null; tmdbId: number }
  | { kind: 'series'; title: string; year: number | null; tmdbId: number; releaseTitle: string | null }
  /** Files kept under `folder` by their own names, such as a track in `Music/Artist/Album`. */
  | { kind: 'files'; folder: string; accept: FileClass[] }

export type FileClass = 'video' | 'audio' | 'book'

/** A downloaded file and where it goes, relative to the storage's prefix. */
export interface ArchivePlacement {
  sourcePath: string
  path: string
  fileName: string
  contentType: string
  sizeBytes: number
  fileIdx: number | null
}

const contentTypes: Record<FileClass, Record<string, string>> = {
  video: {
    mkv: 'video/x-matroska',
    mp4: 'video/mp4',
    m4v: 'video/x-m4v',
    avi: 'video/x-msvideo',
    mov: 'video/quicktime',
    ts: 'video/mp2t',
    m2ts: 'video/mp2t',
    wmv: 'video/x-ms-wmv',
    flv: 'video/x-flv',
    webm: 'video/webm',
    iso: 'application/x-iso9660-image',
  },
  audio: {
    flac: 'audio/flac',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    m4b: 'audio/mp4',
    wav: 'audio/wav',
    aac: 'audio/aac',
    ogg: 'audio/ogg',
    opus: 'audio/opus',
    alac: 'audio/mp4',
    ape: 'audio/x-ape',
    wv: 'audio/x-wavpack',
    dsf: 'audio/x-dsf',
  },
  book: {
    epub: 'application/epub+zip',
    pdf: 'application/pdf',
    mobi: 'application/x-mobipocket-ebook',
    azw3: 'application/vnd.amazon.ebook',
    fb2: 'application/x-fictionbook+xml',
    djvu: 'image/vnd.djvu',
    cbz: 'application/vnd.comicbook+zip',
  },
}

const junkDirectories = new Set([
  'sample',
  'samples',
  'trailer',
  'trailers',
  'extras',
  'featurettes',
  'screens',
  'screenshots',
  'proof',
  'bonus',
  '__macosx',
])
const junkNameToken = /(?:^|[\W_])(sample|trailer|rarbg|etrg|proof)(?:[\W_]|$)/i

/**
 * Places the media files of a download: films as `Movies/Title (Year) [tmdbid-N]/Title (Year).ext`,
 * episodes as `Series/Title (Year) [tmdbid-N]/Season 01/Title (Year) - S01E02.ext`, anything
 * else under its subject's folder. Samples, extras and files of other kinds are left out.
 */
export function planArchive(files: DownloadedFile[], subject: ArchiveSubject): ArchivePlacement[] {
  const accept: FileClass[] = subject.kind === 'files' ? subject.accept : ['video']
  const kept = files
    .map((file) => ({ file, path: normalizePath(file.path) }))
    .filter(({ path }) => path !== null && !isJunk(path))
    .flatMap(({ file, path }) => {
      const contentType = contentTypeOf(path as string, accept)
      return contentType ? [{ ...file, path: path as string, contentType }] : []
    })
    .sort((a, b) => orderOf(a, b, subject))

  const root = sharedRoot(kept.map((file) => file.path))
  const placements = kept.map((file) => {
    const path = placePath(file.path.slice(root.length), subject)
    return {
      sourcePath: file.path,
      path,
      fileName: baseName(path),
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      fileIdx: file.fileIdx,
    }
  })
  return withUniquePaths(placements)
}

function placePath(sourcePath: string, subject: ArchiveSubject): string {
  const extension = extensionOf(sourcePath)
  if (subject.kind === 'movie') {
    const name = titleWithYear(subject.title, subject.year)
    return `Movies/${name} [tmdbid-${subject.tmdbId}]/${name}.${extension}`
  }
  if (subject.kind === 'series') {
    const name = titleWithYear(subject.title, subject.year)
    const show = `Series/${name} [tmdbid-${subject.tmdbId}]`
    const episode = readEpisode(baseName(sourcePath))
    const season = episode?.seasonNumber ?? onlySeason(subject.releaseTitle)
    if (episode) {
      const code = `S${pad(episode.seasonNumber)}E${pad(episode.episodeNumber)}`
      return `${show}/Season ${pad(episode.seasonNumber)}/${name} - ${code}.${extension}`
    }
    const file = segment(baseName(sourcePath)) || `episode.${extension}`
    return season === null ? `${show}/${file}` : `${show}/Season ${pad(season)}/${file}`
  }
  const folder = subject.folder.split('/').map(segment).filter(Boolean).join('/')
  const relative = sourcePath.split('/').map(segment).filter(Boolean).join('/') || `download.${extension}`
  return folder ? `${folder}/${relative}` : relative
}

/** The folder every file sits in, such as a release's own top folder, with its trailing `/`; empty when none. */
function sharedRoot(paths: string[]): string {
  const [first] = paths
  const slash = first?.indexOf('/') ?? -1
  if (slash < 0) return ''
  const root = first.slice(0, slash + 1)
  return paths.every((path) => path.startsWith(root)) ? root : ''
}

/** Episodes in order; otherwise the largest file first, so a film's main feature leads. */
function orderOf(
  a: { path: string; sizeBytes: number },
  b: { path: string; sizeBytes: number },
  subject: ArchiveSubject,
): number {
  if (subject.kind === 'series') {
    const ea = readEpisode(baseName(a.path))
    const eb = readEpisode(baseName(b.path))
    if (ea && eb) {
      if (ea.seasonNumber !== eb.seasonNumber) return ea.seasonNumber - eb.seasonNumber
      if (ea.episodeNumber !== eb.episodeNumber) return ea.episodeNumber - eb.episodeNumber
    }
  }
  if (subject.kind === 'files') return a.path.localeCompare(b.path)
  return b.sizeBytes - a.sizeBytes
}

/** Files that would share a path, such as the two parts of a film, become `<name> - pt2`, and so on. */
function withUniquePaths(placements: ArchivePlacement[]): ArchivePlacement[] {
  const taken = new Set<string>()
  return placements.map((placement) => {
    let path = placement.path
    const extension = extensionOf(path)
    const stem = path.slice(0, path.length - extension.length - 1)
    for (let part = 2; taken.has(path.toLowerCase()); part += 1) {
      path = `${stem} - pt${part}.${extension}`
    }
    taken.add(path.toLowerCase())
    return path === placement.path ? placement : { ...placement, path, fileName: baseName(path) }
  })
}

function normalizePath(path: string): string | null {
  const segments = path.replaceAll('\\', '/').split('/')
  if (segments.some((part) => part === '..')) return null
  const kept = segments.filter((part) => part && part !== '.')
  return kept.length ? kept.join('/') : null
}

function isJunk(path: string): boolean {
  const segments = path.split('/')
  const name = segments.at(-1) ?? ''
  if (name.startsWith('.')) return true
  if (segments.slice(0, -1).some((part) => junkDirectories.has(part.trim().toLowerCase()))) return true
  return junkNameToken.test(name.slice(0, name.length - extensionOf(name).length - 1))
}

function contentTypeOf(path: string, accept: FileClass[]): string | null {
  const extension = extensionOf(path)
  for (const fileClass of accept) {
    const contentType = contentTypes[fileClass][extension]
    if (contentType) return contentType
  }
  return null
}

function onlySeason(releaseTitle: string | null): number | null {
  const seasons = releaseSeasons(releaseTitle ?? '')
  return seasons.length === 1 ? seasons[0] : null
}

function titleWithYear(title: string, year: number | null): string {
  const name = segment(title) || 'Untitled'
  return year ? `${name} (${year})` : name
}

/** A path segment safe on every storage: no separators, reserved or control characters. */
function segment(value: string): string {
  return [...value]
    .filter((character) => character.charCodeAt(0) >= 32)
    .join('')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
}

function extensionOf(path: string): string {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}
