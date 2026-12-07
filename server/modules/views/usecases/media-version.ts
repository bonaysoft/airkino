import { compareFileQuality } from '@server/modules/acquisition'
import type { MediaFileQuality } from '@shared/types/library'
import type { MediaFileTech } from '@shared/types/views'

const CONTAINERS = new Set(['mkv', 'mp4', 'm4v', 'webm', 'avi', 'mov', 'ts', 'm2ts', 'wmv', 'flv', 'mpg', 'mpeg'])

const VIDEO_CODECS: Array<[string, RegExp]> = [
  ['hevc', /\b(?:x265|h ?265|hevc)\b/i],
  ['h264', /\b(?:x264|h ?264|avc)\b/i],
  ['av1', /\bav1\b/i],
  ['vp9', /\bvp9\b/i],
  ['vc1', /\bvc-?1\b/i],
  ['mpeg2', /\bmpeg-?2\b/i],
]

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

export function readFileTech(fileName: string): MediaFileTech {
  const extension = fileName.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? null
  const container = extension && CONTAINERS.has(extension) ? (extension === 'm4v' ? 'mp4' : extension) : null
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

export interface VersionFile {
  id: string
  fileName: string
  sizeBytes: number
  quality: MediaFileQuality
}

export function sameContent(a: VersionFile, b: VersionFile): boolean {
  return a.sizeBytes === b.sizeBytes && a.fileName.toLowerCase() === b.fileName.toLowerCase()
}

export function groupVersions<T extends VersionFile>(files: readonly T[]): T[][] {
  const groups: T[][] = []
  for (const file of files) {
    const group = groups.find((candidate) => candidate.some((member) => sameContent(member, file)))
    if (group) group.push(file)
    else groups.push([file])
  }
  return groups.sort((a, b) => compareFileQuality(a[0] as T, b[0] as T))
}

export function locationRank(health: 'online' | 'unknown' | 'offline'): number {
  return health === 'online' ? 0 : health === 'unknown' ? 1 : 2
}
