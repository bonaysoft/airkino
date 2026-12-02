// Versions of a title: the indexed files of one film or episode, grouped so that
// identical copies in different storages are one version with several locations.
//
// The index does not probe files, so a file's container and codecs are read from
// its name, the way release names spell them (`MKV`, `x265`, `DDP5.1`, `DV`).
// Fields the name does not mention stay null; the web decides playability from
// what is known.

import type { MediaFileQuality, MediaFileTech } from '@shared/types'
import { compareFileQuality } from './availability'

const CONTAINERS = new Set(['mkv', 'mp4', 'm4v', 'webm', 'avi', 'mov', 'ts', 'm2ts', 'wmv', 'flv', 'mpg', 'mpeg'])

// Ordered: the first pattern that matches names the codec. Names are matched with their
// dots and underscores read as spaces, so "H.264" is "H 264".
const VIDEO_CODECS: Array<[string, RegExp]> = [
  ['hevc', /\b(?:x265|h ?265|hevc)\b/i],
  ['h264', /\b(?:x264|h ?264|avc)\b/i],
  ['av1', /\bav1\b/i],
  ['vp9', /\bvp9\b/i],
  ['vc1', /\bvc-?1\b/i],
  ['mpeg2', /\bmpeg-?2\b/i],
]

// Ordered most specific first: "DTS-HD MA" before "DTS", "DDP"/"EAC3" before "DD"/"AC3".
const AUDIO_CODECS: Array<[string, RegExp]> = [
  ['truehd', /\btrue-?hd\b/i],
  ['dts-hd', /\bdts-?(?:hd|x)\b/i],
  ['dts', /\bdts\b/i],
  ['eac3', /\b(?:e-?ac-?3|ddp|dd\+|ddplus)/i],
  ['ac3', /\b(?:ac-?3|dd)(?=\b|\d)/i],
  ['flac', /\bflac\b/i],
  ['opus', /\bopus\b/i],
  ['aac', /\baac/i],
  ['mp3', /\bmp3\b/i],
]

const HDR_FORMATS: Array<[string, RegExp]> = [
  ['dv', /\b(?:dv|dovi|dolby[ .-]?vision)\b/i],
  ['hdr10+', /\bhdr10(?:\+|plus)/i],
  ['hlg', /\bhlg\b/i],
  ['hdr10', /\bhdr(?:10)?\b/i],
]

/** The container and codecs a file's name states; null where it says nothing. */
export function readFileTech(fileName: string): MediaFileTech {
  const extension = fileName.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? null
  const container = extension && CONTAINERS.has(extension) ? (extension === 'm4v' ? 'mp4' : extension) : null
  // Dots and underscores separate words in release names.
  const name = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[._]/g, ' ')
  const channels = name.match(/(?:^|[^\d.])([2-7])[ .]?([01])(?![\d])/)
  return {
    container,
    videoCodec: firstMatch(VIDEO_CODECS, name),
    audioCodec: firstMatch(AUDIO_CODECS, name),
    audioChannels: channels ? `${channels[1]}.${channels[2]}` : null,
    hdr: firstMatch(HDR_FORMATS, name),
    bitDepth: /\b10[ -]?bit\b/i.test(name) ? 10 : null,
  }
}

function firstMatch(patterns: Array<[string, RegExp]>, name: string): string | null {
  return patterns.find(([, pattern]) => pattern.test(name))?.[0] ?? null
}

/** The facts that tell whether two indexed files hold the same content. */
export interface VersionFile {
  id: string
  fileName: string
  sizeBytes: number
  quality: MediaFileQuality
  infoHash: string | null
  fileIdx: number | null
}

/**
 * Whether two files are copies of one content: the same byte size, and either the same
 * file of the same torrent or the same file name. A size match alone is not enough,
 * since two releases can differ only in their names (a different cut or language).
 */
export function sameContent(a: VersionFile, b: VersionFile): boolean {
  if (a.sizeBytes !== b.sizeBytes) return false
  if (a.infoHash && b.infoHash && a.fileIdx !== null && a.fileIdx === b.fileIdx) {
    return a.infoHash.toLowerCase() === b.infoHash.toLowerCase()
  }
  return a.fileName.toLowerCase() === b.fileName.toLowerCase()
}

/** Files grouped into versions, best quality first; each group keeps the files' order. */
export function groupVersions<T extends VersionFile>(files: readonly T[]): T[][] {
  const groups: T[][] = []
  for (const file of files) {
    const group = groups.find((candidate) => candidate.some((member) => sameContent(member, file)))
    if (group) group.push(file)
    else groups.push([file])
  }
  return groups.sort((a, b) => compareFileQuality(a[0] as T, b[0] as T))
}

/** How likely a storage is to serve a file now: online first, unknown next, offline last. */
export function locationRank(health: 'online' | 'unknown' | 'offline'): number {
  return health === 'online' ? 0 : health === 'unknown' ? 1 : 2
}
