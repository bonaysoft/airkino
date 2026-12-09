import type { StorageScanFileGuess } from '@shared/types/library'
import type { StorageDirectories } from '@shared/types/storage'
import { extensionOf, foldersBelow, readNamedTitle, splitDashed, stemOf, stripLeadingDirectory } from './scan-path'

const AUDIO_EXTENSIONS = new Set(['flac', 'mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'alac', 'ape', 'wv', 'dsf'])

export interface AlbumTrack {
  discNumber: number
  trackNumber: number
  title: string
  recordingKey: string | null
  durationMs: number | null
}

export interface MusicFilePlacement {
  discNumber: number
  trackNumber: number | null
  title: string
  recordingKey: string | null
  durationMs: number | null
  format: string
}

export interface AudioResolution {
  bitDepth: number | null
  sampleRateHz: number | null
}

const LOSSLESS_FORMATS = new Set(['flac', 'alac', 'm4a', 'wav', 'ape', 'wv', 'dsf'])

const BIT_DEPTH = '(16|24|32)'
const SAMPLE_RATE_KHZ = '(44\\.1|48|88\\.2|96|176\\.4|192|352\\.8|384)'
const PAIR = new RegExp(
  `(?<![\\d.])${BIT_DEPTH}[\\s_]*(?:bits?)?[\\s_]*[-/][\\s_]*${SAMPLE_RATE_KHZ}(?:[\\s_]*khz)?(?![\\d.])`,
  'i',
)
const BITS = new RegExp(`(?<![\\d.])${BIT_DEPTH}[\\s_-]?bits?(?![a-z])`, 'i')
const RATE = new RegExp(`(?<![\\d.])${SAMPLE_RATE_KHZ}[\\s_-]?khz(?![a-z])`, 'i')

export function readAudioResolution(format: string, ...names: Array<string | null>): AudioResolution {
  const none = { bitDepth: null, sampleRateHz: null }
  if (!LOSSLESS_FORMATS.has(format)) return none
  for (const name of names) {
    if (!name) continue
    const pair = name.match(PAIR)
    if (pair) return { bitDepth: Number(pair[1]), sampleRateHz: toHz(pair[2]) }
    const bits = name.match(BITS)
    const rate = name.match(RATE)
    if (bits || rate) {
      return { bitDepth: bits ? Number(bits[1]) : null, sampleRateHz: rate ? toHz(rate[1]) : null }
    }
  }
  return none
}

function toHz(khz: string): number {
  return Math.round(Number(khz) * 1000)
}

export function isAudioFile(fileName: string, contentType: string | null): boolean {
  if (contentType?.startsWith('audio/')) return true
  return AUDIO_EXTENSIONS.has(extensionOf(fileName))
}

export function audioFormat(fileName: string): string {
  return extensionOf(fileName) || 'audio'
}

export function readTrackPosition(path: string): { discNumber: number | null; trackNumber: number } | null {
  const segments = path.replaceAll('\\', '/').split('/')
  const name = stemOf(segments.at(-1) ?? '')
  const folderDisc = segments
    .slice(0, -1)
    .reverse()
    .map((part) => part.match(/(?:^|[\s._-])(?:cd|disc|disk)[\s._-]*(\d{1,2})(?!\d)/i))
    .find(Boolean)
  const disc = folderDisc ? Number(folderDisc[1]) : null
  const discTrack = name.match(/^(\d{1,2})[-.](\d{1,3})(?!\d)/)
  if (discTrack) return { discNumber: Number(discTrack[1]), trackNumber: Number(discTrack[2]) }
  const leading = name.match(/^(?:track[\s._-]*)?(\d{1,3})(?!\d)/i)
  if (leading) return { discNumber: disc, trackNumber: Number(leading[1]) }
  const inner = name.match(/\s-\s(\d{1,3})(?:\s*[-.]\s*|\s+)\S/)
  if (inner) return { discNumber: disc, trackNumber: Number(inner[1]) }
  return null
}

export function readTrackTitle(fileName: string): string {
  const name = stemOf(fileName.replaceAll('\\', '/').split('/').at(-1) ?? '')
    .replace(/_/g, ' ')
    .trim()
  const numbered = name.match(/^(?:track[\s.-]*)?(?:\d{1,2}[-.])?\d{1,3}(?:\s*[-.)]\s*|\s+)(.+)$/i)
  if (numbered) return numbered[1].trim()
  const inner = name.match(/\s-\s\d{1,3}(?:\s*[-.]\s*|\s+)(.+)$/)
  if (inner) return inner[1].trim()
  return name
}

export function placeAudioFile(path: string, tracks: readonly AlbumTrack[]): MusicFilePlacement {
  const fileName = path.replaceAll('\\', '/').split('/').at(-1) ?? path
  const position = readTrackPosition(path)
  const title = readTrackTitle(fileName)
  const wanted = normalize(title)
  const discs = new Set(tracks.map((track) => track.discNumber))
  const byTitle = wanted
    ? (tracks.find((track) => normalize(track.title) === wanted) ??
      (wanted.length >= 4
        ? tracks.find((track) => {
            const name = normalize(track.title)
            return name.length >= 4 && (wanted.includes(name) || name.includes(wanted))
          })
        : undefined))
    : undefined
  const byNumber =
    position && !namesATrack(title)
      ? tracks.find(
          (track) =>
            track.trackNumber === position.trackNumber &&
            (position.discNumber === null
              ? discs.size === 1 || track.discNumber === 1
              : track.discNumber === position.discNumber),
        )
      : undefined
  const track = byTitle ?? byNumber
  const format = audioFormat(fileName)
  if (track) {
    return {
      discNumber: track.discNumber,
      trackNumber: track.trackNumber,
      title: track.title,
      recordingKey: track.recordingKey,
      durationMs: track.durationMs,
      format,
    }
  }
  return {
    discNumber: position?.discNumber ?? 1,
    trackNumber: position?.trackNumber ?? null,
    title: title || fileName,
    recordingKey: null,
    durationMs: null,
    format,
  }
}

function normalize(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[\p{P}\p{S}\s]+/gu, '')
}

const POSITION_ONLY = /^(?:track)?\d{1,4}$/u

function namesATrack(title: string): boolean {
  const name = normalize(title)
  return name.length > 0 && !POSITION_ONLY.test(name)
}

const DISC_FOLDER = /^(?:cd|disc|disk)[\s._-]*\d{1,2}$/iu
const MUSIC_SHELF_FOLDER = /^(?:music|audio|音乐)$/iu

export function readAlbumGuess(
  path: string,
  root: string,
  directories?: StorageDirectories | null,
): StorageScanFileGuess {
  const folders = foldersBelow(path, root)
  const stripped = stripLeadingDirectory(folders, [directories?.music])
  if (!stripped && folders[0] && MUSIC_SHELF_FOLDER.test(folders[0])) folders.shift()
  if (folders.length > 0 && DISC_FOLDER.test(folders.at(-1) ?? '')) folders.pop()
  const album = folders.at(-1)
  const artistFolder = folders.at(-2) ?? null
  const none = { creator: null, year: null, seasonNumber: null, episodeNumber: null }
  if (!album) return { ...none, title: '' }
  const named = readNamedTitle(album)
  const dashed = splitDashed(named.title)
  const artist = artistFolder ? readNamedTitle(artistFolder).title : null
  const split = dashed && (!artist || sameName(dashed[0], artist))
  return {
    ...none,
    title: split ? dashed[1] : named.title,
    creator: split ? dashed[0] : artist || null,
    year: named.year,
  }
}

function sameName(a: string, b: string): boolean {
  return normalize(a) === normalize(b)
}
